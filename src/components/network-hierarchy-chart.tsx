
"use client";

import React, { useLayoutEffect, useRef } from 'react';
import * as am5 from "@amcharts/amcharts5";
import * as am5hierarchy from "@amcharts/amcharts5/hierarchy";
import am5themes_Animated from "@amcharts/amcharts5/themes/Animated";
import type { User, Voter, Role, Campaign } from '@/lib/types';

interface ChartData {
    name: string;
    id: string;
    roleName: string;
    children: ChartData[];
    /** Tamaño del nodo = tamaño total de su red (equipo + votantes). */
    value: number;
    /** Votantes en todo el subárbol (directos + de su descendencia). */
    voterCount: number;
    /** Usuarios (equipo) en todo el subárbol. */
    teamCount: number;
    isVoter?: boolean;
    isCampaign?: boolean;
}

// Paleta fija vívida (estable por rol): evita el parseo de CSS/HSL de amCharts.
const ROLE_PALETTE = [
    0x2563eb, 0x059669, 0xdb2777, 0x7c3aed, 0x0891b2,
    0xca8a04, 0xdc2626, 0x4f46e5, 0x16a34a, 0x9333ea,
];
function stringToColor(str: string): am5.Color {
    let hash = 0;
    for (let i = 0; i < str.length; i++) {
        hash = str.charCodeAt(i) + ((hash << 5) - hash);
    }
    return am5.color(ROLE_PALETTE[Math.abs(hash) % ROLE_PALETTE.length]);
}

const CAMPAIGN_COLOR = am5.color(0x4338ca); // indigo-700
const VOTER_COLOR = am5.color(0xf59e0b);    // amber-500

interface BuildResult {
    root: ChartData;
    totalUsers: number;
    totalVoters: number;
}

const buildHierarchyData = (
    campaign: Campaign,
    allUsers: User[],
    allVoters: Voter[],
    allRoles: Role[],
): BuildResult => {
    const roleMap = new Map(allRoles.map(role => [role.id, role.name]));
    const adminRolesToExclude = ['admin', 'super'];

    // 1. Usuarios de ESTA campaña (excluye admin/super: son operativos, no red).
    const campaignUsers = allUsers.filter(u => {
        const roleName = roleMap.get(u.roleId)?.toLowerCase() || '';
        return (
            u.status === 'activo' &&
            Array.isArray(u.campaignIds) &&
            u.campaignIds.includes(campaign.id) &&
            !adminRolesToExclude.includes(roleName)
        );
    });
    const campaignUserIds = new Set(campaignUsers.map(u => u.id));

    // Votantes activos NO convertidos en usuario (el convertido aparece como
    // nodo de usuario con su propia descendencia, nunca duplicado como hoja).
    const activeVoters = allVoters.filter(v => v.status === 'activo' && !v.userId);

    let totalUsers = 0;
    let totalVoters = 0;

    // 2. Rama recursiva de un usuario: su equipo (parentId) + sus votantes (promoterId).
    const buildBranch = (user: User, seen: Set<string>): ChartData => {
        seen.add(user.id);
        totalUsers += 1;

        const childUsers = campaignUsers.filter(
            child => child.parentId === user.id && !seen.has(child.id),
        );
        const childUserNodes = childUsers.map(c => buildBranch(c, seen));

        const directVoters = activeVoters
            .filter(voter => voter.promoterId === user.id)
            .map<ChartData>(voter => {
                totalVoters += 1;
                return {
                    id: voter.id,
                    name: `${voter.firstName} ${voter.lastName}`,
                    roleName: 'Votante',
                    children: [],
                    value: 1,
                    voterCount: 0,
                    teamCount: 0,
                    isVoter: true,
                };
            });

        const teamCount =
            childUserNodes.length + childUserNodes.reduce((s, c) => s + c.teamCount, 0);
        const voterCount =
            directVoters.length + childUserNodes.reduce((s, c) => s + c.voterCount, 0);

        return {
            id: user.id,
            name: `${user.firstName} ${user.lastName}`,
            roleName: roleMap.get(user.roleId) || 'Sin rol',
            children: [...childUserNodes, ...directVoters],
            value: Math.max(1, teamCount + voterCount),
            voterCount,
            teamCount,
        };
    };

    // 3. Raíces: usuarios sin padre (o cuyo padre no está en esta campaña).
    const seen = new Set<string>();
    const rootUsers = campaignUsers.filter(
        u => !u.parentId || !campaignUserIds.has(u.parentId),
    );
    const rootNodes = rootUsers.map(u => buildBranch(u, seen));

    const root: ChartData = {
        id: campaign.id,
        name: campaign.name,
        roleName: 'Campaña',
        isCampaign: true,
        children: rootNodes,
        value: Math.max(1, rootNodes.reduce((s, n) => s + n.value, 0)),
        voterCount: rootNodes.reduce((s, n) => s + n.voterCount, 0),
        teamCount: rootNodes.reduce((s, n) => s + n.teamCount, 0),
    };

    return { root, totalUsers, totalVoters };
};

interface NetworkHierarchyChartProps {
    campaign: Campaign;
    users: User[];
    voters: Voter[];
    roles: Role[];
}

export default function NetworkHierarchyChart({ campaign, users, voters, roles }: NetworkHierarchyChartProps) {
    const chartRef = useRef<HTMLDivElement>(null);
    const { root: data, totalUsers, totalVoters } = React.useMemo(
        () => buildHierarchyData(campaign, users, voters, roles),
        [campaign, users, voters, roles],
    );

    useLayoutEffect(() => {
        if (!chartRef.current || !data || data.children.length === 0) return;

        const root = am5.Root.new(chartRef.current);
        root.setThemes([am5themes_Animated.new(root)]);

        const zoomableContainer = root.container.children.push(
            am5.ZoomableContainer.new(root, {
                width: am5.p100,
                height: am5.p100,
                wheelable: true,
                pinchZoom: true,
            }),
        );
        zoomableContainer.children.push(am5.ZoomTools.new(root, { target: zoomableContainer }));

        const series = zoomableContainer.contents.children.push(
            am5hierarchy.ForceDirected.new(root, {
                valueField: "value",
                categoryField: "name",
                childDataField: "children",
                idField: "id",
                // LIVIANO: solo campaña + primer nivel al cargar. Los votantes (y
                // sub-equipos) se despliegan al hacer clic en su usuario, así no
                // se simulan/dibujan cientos/miles de nodos de entrada.
                initialDepth: 1,
                topDepth: 0,
                minRadius: 9,
                maxRadius: 42,
                centerStrength: 0.45,
                manyBodyStrength: -14,
                linkWithStrength: 0,
                velocityDecay: 0.5,
            }),
        );

        series.nodes.template.setAll({
            // Tooltip solo informativo en usuarios/campaña (ver adapter abajo).
            tooltipText: "[bold]{name}[/]\nRol: {roleName}\nEquipo: {teamCount}  ·  Votantes: {voterCount}",
            cursor: "pointer",
            toggleKey: "disabled",
        } as any);
        // Votantes: sin interacción (sin tooltip, sin coste de hover) → livianos.
        series.nodes.template.adapters.add("interactive", (val, target) => {
            const dc = target.dataItem?.dataContext as ChartData | undefined;
            return dc?.isVoter ? false : val;
        });

        series.circles.template.setAll({
            strokeWidth: 2,
            strokeOpacity: 0.9,
            fillOpacity: 0.95,
        });
        // Votantes: borde más fino para abaratar el pintado masivo.
        series.circles.template.adapters.add("strokeWidth", (w, target) => {
            const dc = target.dataItem?.dataContext as ChartData | undefined;
            return dc?.isVoter ? 0 : w;
        });
        series.circles.template.adapters.add("fill", (fill, target) => {
            const dc = target.dataItem?.dataContext as ChartData | undefined;
            if (dc?.isCampaign) return CAMPAIGN_COLOR;
            if (dc?.isVoter) return VOTER_COLOR;
            if (dc?.roleName) return stringToColor(dc.roleName);
            return fill;
        });
        series.circles.template.adapters.add("stroke", (stroke, target) => {
            const dc = target.dataItem?.dataContext as ChartData | undefined;
            if (dc?.isCampaign) return CAMPAIGN_COLOR;
            if (dc?.isVoter) return VOTER_COLOR;
            if (dc?.roleName) return stringToColor(dc.roleName);
            return stroke;
        });

        series.links.template.setAll({
            strokeWidth: 1.5,
            strokeOpacity: 0.35,
        });

        // Etiquetas: SOLO el rol en usuarios que tengan rol (y el nombre de la
        // campaña en la raíz). Los votantes no llevan texto → nodos livianos.
        series.labels.template.setAll({
            fontSize: 11,
            fontWeight: "500",
            oversizedBehavior: "truncate",
            maxWidth: 110,
        });
        series.labels.template.adapters.add("text", (text, target) => {
            const dc = target.dataItem?.dataContext as ChartData | undefined;
            if (!dc || dc.isVoter) return "";
            if (dc.isCampaign) return dc.name;
            return dc.roleName && dc.roleName !== "Sin rol" ? dc.roleName : "";
        });
        series.labels.template.adapters.add("forceHidden", (hidden, target) => {
            const dc = target.dataItem?.dataContext as ChartData | undefined;
            if (!dc) return hidden;
            if (dc.isVoter) return true;
            if (!dc.isCampaign && (!dc.roleName || dc.roleName === "Sin rol")) return true;
            return hidden;
        });

        series.data.setAll([data]);
        series.set("selectedDataItem", series.dataItems[0]);
        series.appear(800, 100);

        return () => {
            root.dispose();
        };
    }, [data]);

    if (!data || data.children.length === 0) {
        return (
            <div className="flex h-full flex-col items-center justify-center gap-2 p-6 text-center">
                <p className="font-medium text-muted-foreground">
                    Esta campaña aún no tiene red para mostrar.
                </p>
                <p className="max-w-md text-sm text-muted-foreground">
                    Asigna usuarios (promotores/coordinadores) a esta campaña y registra votantes
                    con su promotor. La red crece a medida que cada usuario trae votantes y, cuando
                    un votante se convierte en usuario, también suma su propia descendencia.
                </p>
            </div>
        );
    }

    return (
        <div className="relative h-full w-full">
            <div ref={chartRef} className="h-full w-full" />
            {/* Resumen + leyenda superpuestos */}
            <div className="pointer-events-none absolute left-3 top-3 flex flex-col gap-1 rounded-md border bg-background/85 px-3 py-2 text-xs shadow-sm backdrop-blur">
                <span className="font-semibold">{campaign.name}</span>
                <span className="text-muted-foreground">
                    {totalUsers} usuario(s) · {totalVoters} votante(s)
                </span>
                <span className="text-[11px] text-muted-foreground/80">
                    Haz clic en un usuario para desplegar sus votantes.
                </span>
            </div>
            <div className="pointer-events-none absolute right-3 top-3 flex flex-col gap-1 rounded-md border bg-background/85 px-3 py-2 text-xs shadow-sm backdrop-blur">
                <span className="flex items-center gap-2">
                    <span className="inline-block h-3 w-3 rounded-full" style={{ background: '#4338ca' }} />
                    Campaña
                </span>
                <span className="flex items-center gap-2">
                    <span className="inline-block h-3 w-3 rounded-full" style={{ background: '#22c55e' }} />
                    Equipo (color por rol)
                </span>
                <span className="flex items-center gap-2">
                    <span className="inline-block h-3 w-3 rounded-full" style={{ background: '#f59e0b' }} />
                    Votante
                </span>
            </div>
        </div>
    );
}

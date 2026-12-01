"use client"
import React from 'react';
import dynamic from 'next/dynamic';
import { useCollection, useFirestore, useMemoFirebase, useUser } from '@/firebase';
import { collection, query, where, getCountFromServer } from 'firebase/firestore';
import type { User, Role, Campaign } from '@/lib/types';
import { Loader2 } from 'lucide-react';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { usePermissions } from '@/hooks/usePermissions';

const NetworkHierarchyChart = dynamic(() => import('@/components/network-hierarchy-chart'), {
    ssr: false,
    loading: () => (
        <div className="flex items-center justify-center h-full">
            <Loader2 className="h-10 w-10 animate-spin text-primary" />
        </div>
    )
});

const ADMIN_ROLE_NAMES = ['admin', 'super_admin', 'super', 'administrador'];

export default function NetworkPage() {
    const firestore = useFirestore();
    const { user: authUser, isLoading: permissionsLoading, hasPermission } = usePermissions();

    const usersCollectionRef = useMemoFirebase(() => firestore ? collection(firestore, `users`) : null, [firestore]);
    const rolesCollectionRef = useMemoFirebase(() => firestore ? collection(firestore, `roles`) : null, [firestore]);
    const campaignsCollectionRef = useMemoFirebase(() => firestore ? collection(firestore, `campaigns`) : null, [firestore]);

    const { data: usersData, isLoading: usersLoading } = useCollection<User>(usersCollectionRef);
    const { data: rolesData, isLoading: rolesLoading } = useCollection<Role>(rolesCollectionRef);
    const { data: campaignsData, isLoading: campaignsLoading } = useCollection<Campaign>(campaignsCollectionRef);

    const [selectedCampaignId, setSelectedCampaignId] = React.useState<string | undefined>(undefined);

    // OPTIMIZACIÓN DE LECTURAS: en vez de leer TODA la colección `voters` (una
    // lectura por votante), contamos los votantes por usuario con consultas de
    // agregación `count()` (cada una ≈ 1 lectura). El mapa solo necesita CUÁNTOS
    // votantes trajo cada usuario, no sus documentos → ~N lecturas (N=usuarios).
    const [voterCounts, setVoterCounts] = React.useState<Record<string, number>>({});
    const [countsLoading, setCountsLoading] = React.useState(false);

    const countableUserIds = React.useMemo(() => {
        if (!usersData || !rolesData) return [] as string[];
        const roleMap = new Map(rolesData.map(r => [r.id, r.name?.toLowerCase()]));
        const adminRoles = ['admin', 'super'];
        return usersData
            .filter(u => u.status === 'activo' && !adminRoles.includes(roleMap.get(u.roleId) || ''))
            .map(u => u.id)
            .sort();
    }, [usersData, rolesData]);
    const countsKey = countableUserIds.join(',');

    React.useEffect(() => {
        if (!firestore || countableUserIds.length === 0) { setVoterCounts({}); return; }
        let cancelled = false;
        setCountsLoading(true);
        (async () => {
            try {
                const votersCol = collection(firestore, 'voters');
                const entries = await Promise.all(countableUserIds.map(async (uid) => {
                    try {
                        const snap = await getCountFromServer(query(votersCol, where('promoterId', '==', uid)));
                        return [uid, snap.data().count] as const;
                    } catch {
                        return [uid, 0] as const;
                    }
                }));
                if (!cancelled) setVoterCounts(Object.fromEntries(entries));
            } finally {
                if (!cancelled) setCountsLoading(false);
            }
        })();
        return () => { cancelled = true; };
        // countsKey resume countableUserIds; refetch solo cuando cambia el set.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [firestore, countsKey]);

    const activeCampaigns = React.useMemo(() => {
        if (!campaignsData || !authUser || !usersData || !rolesData || !hasPermission('campaign:read')) return [];
        
        const currentUserData = usersData.find(u => u.id === authUser.id);
        const userRole = rolesData.find(r => r.id === currentUserData?.roleId)?.name?.toLowerCase();
        const isAdmin = userRole && ADMIN_ROLE_NAMES.includes(userRole);

        const allActive = campaignsData.filter(c => c.status === 'En Campaña');

        if (isAdmin) {
            return allActive;
        }

        return allActive.filter(c => currentUserData?.campaignIds.includes(c.id));
    }, [campaignsData, authUser, usersData, rolesData, hasPermission]);
    
    React.useEffect(() => {
        if (selectedCampaignId === undefined && activeCampaigns.length > 0) {
            setSelectedCampaignId(activeCampaigns[0].id);
        }
    }, [activeCampaigns, selectedCampaignId]);
    
    const selectedCampaign = campaignsData?.find(c => c.id === selectedCampaignId);
    const isLoading = usersLoading || rolesLoading || campaignsLoading || permissionsLoading || countsLoading;

    return (
        <div className="flex flex-col gap-8">
            <div className="flex items-center justify-between">
                <div>
                    <h1 className="text-3xl font-bold tracking-tight">Mapa de Red Jerárquico</h1>
                    <p className="text-muted-foreground">Visualiza la estructura completa de tu equipo de campaña y sus resultados.</p>
                </div>
                {activeCampaigns.length > 0 && (
                    <Select value={selectedCampaignId} onValueChange={setSelectedCampaignId}>
                        <SelectTrigger className="w-[280px]">
                            <SelectValue placeholder="Selecciona una campaña" />
                        </SelectTrigger>
                        <SelectContent>
                            {activeCampaigns.map(campaign => (
                                <SelectItem key={campaign.id} value={campaign.id}>
                                    {campaign.name}
                                </SelectItem>
                            ))}
                        </SelectContent>
                    </Select>
                )}
            </div>
            <Card>
                <CardHeader>
                    <CardTitle>Estructura de: {selectedCampaign ? selectedCampaign.name : 'Cargando...'}</CardTitle>
                    <CardDescription>Organigrama desde la dirección hasta los votantes registrados.</CardDescription>
                </CardHeader>
                <CardContent className="h-[700px] w-full p-0">
                    {isLoading ? (
                        <div className="flex items-center justify-center h-full">
                            <Loader2 className="h-10 w-10 animate-spin text-primary" />
                        </div>
                    ) : (selectedCampaign && usersData && rolesData) ? (
                        <NetworkHierarchyChart
                            campaign={selectedCampaign}
                            users={usersData}
                            voterCounts={voterCounts}
                            roles={rolesData}
                        />
                    ) : (
                        <div className="flex items-center justify-center h-full">
                            <p className="text-muted-foreground">
                                {activeCampaigns.length === 0 ? "No hay campañas activas para mostrar." : "Selecciona una campaña para ver su estructura."}
                            </p>
                        </div>
                    )}
                </CardContent>
            </Card>
        </div>
    );
}

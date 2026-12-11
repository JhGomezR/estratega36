
"use client"
import * as React from "react"
import { useForm } from "react-hook-form"
import { zodResolver } from "@hookform/resolvers/zod"
import { z } from "zod"
import type { Role } from "@/lib/types"
import { permissionGroups, PERMISSION_GROUP_MODULES } from "@/lib/types"
import { useAllowedModules } from "@/firebase"
import { Button } from "@/components/ui/button"
import {
  Form,
  FormControl,
  FormDescription,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from "@/components/ui/form"
import { Input } from "@/components/ui/input"
import { Checkbox } from "@/components/ui/checkbox"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { Card, CardContent, CardHeader, CardTitle } from "./ui/card"
import { ScrollArea } from "./ui/scroll-area"
import {
    Target,
    Users,
    UserCog,
    Shield,
    Building,
    ListChecks,
    Phone,
    BarChart,
    Palette,
    type LucideIcon
} from "lucide-react"
import { Switch } from "./ui/switch"

const roleFormSchema = z.object({
  name: z.string().min(3, "El nombre debe tener al menos 3 caracteres."),
  permissions: z.array(z.string()).min(1, "Debes seleccionar al menos un permiso."),
  status: z.enum(['activo', 'inactivo']),
  trash: z.boolean().optional(),
  // Enmascaramiento de PII en pantalla (true = enmascarado). Por defecto ON.
  maskPhone: z.boolean(),
  maskEmail: z.boolean(),
});

type RoleFormValues = z.infer<typeof roleFormSchema>;

interface RoleFormProps {
  role?: Role | null;
  onSubmit: (data: RoleFormValues) => void;
  onCancel: () => void;
}

const actions: ('read' | 'create' | 'update' | 'delete')[] = ['read', 'create', 'update', 'delete'];
const actionLabels: Record<string, string> = {
    read: "Ver",
    create: "Crear",
    update: "Editar",
    delete: "Eliminar"
};

const moduleIcons: Record<string, LucideIcon> = {
    campaign: Target,
    voter: Users,
    user: UserCog,
    role: Shield,
    city: Building,
    task: ListChecks,
    call: Phone,
    report: BarChart,
    setting: Palette
};


export function RoleForm({ role, onSubmit, onCancel }: RoleFormProps) {
  const form = useForm<RoleFormValues>({
    resolver: zodResolver(roleFormSchema),
    defaultValues: {
      name: role?.name ?? "",
      permissions: role?.permissions ?? [],
      status: role?.status ?? 'activo',
      trash: role?.trash ?? false,
      // Por defecto ENMASCARADO (true) para roles nuevos y para roles antiguos
      // sin el campo (retrocompatibilidad): privacidad desde el inicio.
      maskPhone: role?.maskPhone ?? true,
      maskEmail: role?.maskEmail ?? true,
    },
  });

  const { control, handleSubmit, setValue, watch } = form;
  const currentPermissions = watch('permissions');

  // Solo se ofrecen permisos de módulos que el PLAN del tenant incluye. Si el
  // plan no habilita un módulo, su grupo de permisos ni siquiera aparece.
  const allowedModules = useAllowedModules();
  const visibleGroups = React.useMemo(
    () =>
      Object.entries(permissionGroups).filter(([module]) => {
        const mods = PERMISSION_GROUP_MODULES[module] ?? [];
        // Grupo solo-plataforma (p. ej. `log`): nunca en roles de tenant.
        if (mods.length === 0) return false;
        // Sin plan definido → backward-compat: se muestran todos los de tenant.
        return allowedModules === null || mods.some((m) => allowedModules.has(m));
      }),
    [allowedModules]
  );
  const visiblePermissions = React.useMemo(
    () => visibleGroups.flatMap(([module, actions]) => actions.map((a) => `${module}:${a}`)),
    [visibleGroups]
  );

  const handlePermissionChange = (permission: string, isChecked: boolean) => {
    const updatedPermissions = isChecked
      ? [...currentPermissions, permission]
      : currentPermissions.filter(p => p !== permission);
    setValue('permissions', updatedPermissions, { shouldValidate: true });
  }

  const handleRowToggle = (module: string, isChecked: boolean) => {
      const modulePermissions = permissionGroups[module].map(action => `${module}:${action}`);
      let updatedPermissions = [...currentPermissions];

      if (isChecked) {
          modulePermissions.forEach(p => {
              if (!updatedPermissions.includes(p)) {
                  updatedPermissions.push(p);
              }
          })
      } else {
          updatedPermissions = updatedPermissions.filter(p => !modulePermissions.includes(p));
      }
       setValue('permissions', updatedPermissions, { shouldValidate: true });
  }

  const handleSelectAll = (isChecked: boolean) => {
    if (isChecked) {
      // Marca todos los VISIBLES conservando cualquier permiso preexistente de
      // módulos ocultos (p. ej. si el rol se creó bajo un plan superior).
      setValue('permissions', [...new Set([...currentPermissions, ...visiblePermissions])], { shouldValidate: true });
    } else {
      setValue('permissions', currentPermissions.filter((p) => !visiblePermissions.includes(p)), { shouldValidate: true });
    }
  }

  const allPermissionsSelected = visiblePermissions.length > 0 && visiblePermissions.every((p) => currentPermissions.includes(p));
  const somePermissionsSelected = visiblePermissions.some((p) => currentPermissions.includes(p)) && !allPermissionsSelected;

  return (
    <Form {...form}>
      <form onSubmit={handleSubmit(onSubmit)} className="space-y-6">
        <div className="grid grid-cols-2 gap-4">
            <FormField
            control={control}
            name="name"
            render={({ field }) => (
                <FormItem className="col-span-2 sm:col-span-1">
                <FormLabel>Nombre del Rol</FormLabel>
                <FormControl>
                    <Input placeholder="Ej: Voluntario" {...field} disabled={!!role}/>
                </FormControl>
                <FormMessage />
                </FormItem>
            )}
            />
            <FormField
            control={form.control}
            name="status"
            render={({ field }) => (
                <FormItem className="flex flex-row items-center justify-between rounded-lg border p-3 shadow-sm col-span-2 sm:col-span-1">
                    <div className="space-y-0.5">
                        <FormLabel>Estado</FormLabel>
                    </div>
                    <FormControl>
                        <Switch
                        checked={field.value === 'activo'}
                        onCheckedChange={(checked) => field.onChange(checked ? 'activo' : 'inactivo')}
                        />
                    </FormControl>
                </FormItem>
            )}
            />
        </div>
        
        <Card>
            <CardHeader>
                <CardTitle>Permisos</CardTitle>
                <FormDescription>
                    Selecciona los permisos que tendrá este rol.
                </FormDescription>
            </CardHeader>
            <CardContent>
                <ScrollArea className="h-72 w-full">
                    <Table>
                        <TableHeader>
                            <TableRow>
                                <TableHead className="w-[200px]">Módulo</TableHead>
                                 <TableHead className="text-center">
                                    <div className="flex items-center gap-3 justify-center">
                                       <span>Todos</span>
                                        <Checkbox
                                            checked={allPermissionsSelected || (somePermissionsSelected ? 'indeterminate' : false)}
                                            onCheckedChange={(checked) => handleSelectAll(!!checked)}
                                        />
                                    </div>
                                </TableHead>
                                {actions.map(action => <TableHead key={action}>{actionLabels[action]}</TableHead>)}
                            </TableRow>
                        </TableHeader>
                        <TableBody>
                            {visibleGroups.map(([module, moduleActions]) => {
                                const Icon = moduleIcons[module];
                                const allModuleActionsExist = moduleActions.every(action => currentPermissions.includes(`${module}:${action}`));
                                const someModuleActionsExist = moduleActions.some(action => currentPermissions.includes(`${module}:${action}`));

                                return (
                                    <TableRow key={module}>
                                        <TableCell className="font-medium capitalize flex items-center gap-3">
                                            {Icon && <Icon className="h-5 w-5 text-muted-foreground"/>}
                                            {module.replace(/_/g, ' ')}
                                        </TableCell>
                                        <TableCell className="text-center">
                                            <Checkbox
                                                checked={allModuleActionsExist || (someModuleActionsExist && !allModuleActionsExist ? 'indeterminate' : false)}
                                                onCheckedChange={(checked) => handleRowToggle(module, !!checked)}
                                            />
                                        </TableCell>
                                        {actions.map(action => {
                                            const permission = `${module}:${action}`;
                                            const hasPermission = moduleActions.includes(action as any);

                                            return (
                                                <TableCell key={action}>
                                                    {hasPermission ? (
                                                        <Checkbox
                                                            checked={currentPermissions.includes(permission)}
                                                            onCheckedChange={(checked) => handlePermissionChange(permission, !!checked)}
                                                        />
                                                    ) : null}
                                                </TableCell>
                                            )
                                        })}
                                    </TableRow>
                                )
                            })}
                        </TableBody>
                    </Table>
                </ScrollArea>
                <FormField
                    control={control}
                    name="permissions"
                    render={() => (
                        <FormItem>
                             <FormMessage className="mt-4" />
                        </FormItem>
                    )}
                />
            </CardContent>
        </Card>

        <Card>
            <CardHeader>
                <CardTitle>Privacidad de datos (enmascaramiento)</CardTitle>
                <FormDescription>
                    Con el enmascaramiento activado, este rol verá los datos parcialmente ocultos
                    (p. ej. <span className="font-mono">300***4567</span> / <span className="font-mono">a***@dominio.com</span>).
                    Por defecto está activado. Los administradores siempre ven el dato completo.
                </FormDescription>
            </CardHeader>
            <CardContent className="space-y-3">
                <FormField
                    control={control}
                    name="maskPhone"
                    render={({ field }) => (
                        <FormItem className="flex flex-row items-center justify-between rounded-lg border p-3 shadow-sm">
                            <div className="space-y-0.5">
                                <FormLabel>Enmascarar teléfono</FormLabel>
                                <FormDescription>Oculta parcialmente el número de teléfono.</FormDescription>
                            </div>
                            <FormControl>
                                <Switch checked={field.value} onCheckedChange={field.onChange} />
                            </FormControl>
                        </FormItem>
                    )}
                />
                <FormField
                    control={control}
                    name="maskEmail"
                    render={({ field }) => (
                        <FormItem className="flex flex-row items-center justify-between rounded-lg border p-3 shadow-sm">
                            <div className="space-y-0.5">
                                <FormLabel>Enmascarar correo</FormLabel>
                                <FormDescription>Oculta parcialmente la dirección de correo.</FormDescription>
                            </div>
                            <FormControl>
                                <Switch checked={field.value} onCheckedChange={field.onChange} />
                            </FormControl>
                        </FormItem>
                    )}
                />
            </CardContent>
        </Card>

        <div className="flex justify-end gap-2">
          <Button type="button" variant="outline" onClick={onCancel}>
            Cancelar
          </Button>
          <Button type="submit">Guardar</Button>
        </div>
      </form>
    </Form>
  )
}

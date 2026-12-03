
"use client"
import * as React from "react"
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  CardDescription,
  CardFooter,
} from "@/components/ui/card"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table"
import { Button } from "@/components/ui/button"
import { PlusCircle, Edit, Trash2, ChevronLeft, ChevronRight, Search, Loader2, UserPlus } from "lucide-react"
import type { Voter, City, User, Role, ManagedList, Campaign } from "@/lib/types"
import { VoterForm, type VoterFormValues } from "@/components/voter-form"
import { UserForm, type UserFormValues } from "@/components/user-form"
import { createUser } from "@/app/administration/users/actions"
import { getImpersonatedTenantId } from "@/firebase/tenant-db"
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip"
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from "@/components/ui/dialog"
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog"
import { format, parseISO } from "date-fns"
import { useAuth, useCollection, useFirestore, useMemoFirebase, useUser, usePlatformClaims } from "@/firebase"
import { usePermissions } from "@/hooks/usePermissions"
import { collection, doc, collectionGroup, addDoc, writeBatch } from "firebase/firestore"
import { setDocumentNonBlocking } from "@/firebase/non-blocking-updates"
import { useToast } from "@/hooks/use-toast"
import { geocodeAddress } from "@/ai/flows/geocode-address"
import { Input } from "@/components/ui/input"
import { Checkbox } from "@/components/ui/checkbox"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { logAuditEvent } from "@/lib/audit-log-client"

const VOTERS_PER_PAGE = 15;

export default function VotersPage() {
  const firestore = useFirestore();
  const { toast } = useToast();
  const auth = useAuth();
  const platformClaims = usePlatformClaims();
  const { isAdmin, hasPermission } = usePermissions();
  const { user: currentUser, isUserLoading: currentUserLoading } = useUser();

  const votersCollectionRef = useMemoFirebase(() => firestore ? collection(firestore, `voters`) : null, [firestore]);
  const usersCollectionRef = useMemoFirebase(() => firestore ? collection(firestore, `users`) : null, [firestore]);
  const rolesCollectionRef = useMemoFirebase(() => firestore ? collection(firestore, `roles`) : null, [firestore]);
  const listsCollectionRef = useMemoFirebase(() => firestore ? collection(firestore, `lists`) : null, [firestore]);
  const citiesCollectionGroup = useMemoFirebase(() => firestore ? collectionGroup(firestore, 'cities') : null, [firestore]);
  const campaignsCollectionRef = useMemoFirebase(() => firestore ? collection(firestore, `campaigns`) : null, [firestore]);

  const { data: votersData, isLoading: votersLoading } = useCollection<Voter>(votersCollectionRef);
  const { data: users, isLoading: usersLoading } = useCollection<User>(usersCollectionRef);
  const { data: roles, isLoading: rolesLoading } = useCollection<Role>(rolesCollectionRef);
  const { data: managedLists, isLoading: listsLoading } = useCollection<ManagedList>(listsCollectionRef);
  const { data: allCities, isLoading: citiesLoading } = useCollection<City>(citiesCollectionGroup);
  const { data: campaigns } = useCollection<Campaign>(campaignsCollectionRef);

  const [selectedVoter, setSelectedVoter] = React.useState<Voter | null>(null)
  const [isFormOpen, setIsFormOpen] = React.useState(false)
  const [voterToDelete, setVoterToDelete] = React.useState<Voter | null>(null)
  const [voterToConvert, setVoterToConvert] = React.useState<Voter | null>(null)
  const [converting, setConverting] = React.useState(false)
  const [searchQuery, setSearchQuery] = React.useState("");
  const [currentPage, setCurrentPage] = React.useState(1);
  // Selección para asignación masiva de campaña (solo admin).
  const [selectedIds, setSelectedIds] = React.useState<Set<string>>(new Set());
  const [bulkCampaign, setBulkCampaign] = React.useState("");
  const [bulkAssigning, setBulkAssigning] = React.useState(false);

  const promoters = React.useMemo(() => {
    if (!users) return [];
    // Allow all active users to be selected as a promoter
    return users.filter(u => u.status === 'activo');
  }, [users]);

  const voters = React.useMemo(() => {
    if (!votersData || !currentUser || !users || !roles) return [];

    const activeVoters = votersData.filter(v => v.status !== 'inactivo');

    const currentUserData = users.find(u => u.id === currentUser.uid);
    const currentUserRole = currentUserData ? roles.find(r => r.id === currentUserData.roleId)?.name.toLowerCase() : undefined;
    const adminRoles = ['admin', 'super_admin', 'super', 'administrador'];
    const isAdmin = platformClaims?.platformAdmin || (currentUserRole ? adminRoles.includes(currentUserRole) : false);

    // Admin (o platformAdmin): ve todos los votantes activos.
    if (isAdmin) return activeVoters;

    if (!currentUserData) return [];

    // Scoping por rol existente (equipo del líder / propios del promotor).
    let scoped: Voter[];
    if (currentUserRole === 'lider') {
      const leaderId = currentUser.uid;
      const teamMemberIds = users.filter(u => u.parentId === leaderId).map(u => u.id);
      const allTeamIds = [leaderId, ...teamMemberIds];
      scoped = activeVoters.filter(voter => allTeamIds.includes(voter.promoterId));
    } else if (currentUserRole === 'promotor' || currentUserRole === 'voluntario') {
      scoped = activeVoters.filter(voter => voter.promoterId === currentUser.uid);
    } else {
      scoped = [];
    }

    // Fase C: los no-admin solo ven votantes de campañas 'En Campaña' (los 'Sin
    // campaña' o en Futura/Finalizada/Archivada quedan ocultos).
    const enCampanaIds = new Set((campaigns || []).filter(c => c.status === 'En Campaña').map(c => c.id));
    return scoped.filter(v => v.campaignId && enCampanaIds.has(v.campaignId));

  }, [votersData, currentUser, users, roles, platformClaims, campaigns]);
  

  const lists = React.useMemo(() => {
    const listsMap: Record<string, ManagedList | undefined> = {};
    if (managedLists) {
        managedLists.forEach(list => {
            listsMap[list.id] = list;
        });
    }
    return listsMap;
  }, [managedLists]);
  
  const cityNames = React.useMemo(() => {
    if (!allCities) return {};
    return allCities.reduce((acc, city) => {
        acc[city.id] = city.name;
        return acc;
    }, {} as Record<string, string>);
  }, [allCities]);

  
  const getCityName = (cityId: string) => cityNames[cityId] || 'N/A';
  
  const getPromoterName = (promoterId: string) => {
      const promoter = users?.find(p => p.id === promoterId);
      return promoter ? `${promoter.firstName} ${promoter.lastName}` : 'N/A';
  }

  const getCampaignName = (campaignId?: string) => {
      if (!campaignId) return '—';
      return campaigns?.find(c => c.id === campaignId)?.name || '—';
  }

  const filteredVoters = React.useMemo(() => {
    if (!voters) return [];
    if (!searchQuery) return voters;
    const lowercasedQuery = searchQuery.toLowerCase();
    return voters.filter(voter => 
      `${voter.firstName} ${voter.lastName}`.toLowerCase().includes(lowercasedQuery) ||
      voter.idNumber.toLowerCase().includes(lowercasedQuery) ||
      getCityName(voter.cityId).toLowerCase().includes(lowercasedQuery) ||
      getPromoterName(voter.promoterId).toLowerCase().includes(lowercasedQuery)
    );
  }, [voters, searchQuery, cityNames, users]);
  
  const paginatedVoters = React.useMemo(() => {
    const startIndex = (currentPage - 1) * VOTERS_PER_PAGE;
    return filteredVoters.slice(startIndex, startIndex + VOTERS_PER_PAGE);
  }, [filteredVoters, currentPage]);

  const totalPages = Math.ceil(filteredVoters.length / VOTERS_PER_PAGE);

  // --- Asignación masiva de campaña (solo admin) ---
  const assignableCampaigns = React.useMemo(
    () => (campaigns || []).filter(c => c.status !== 'Archivada'),
    [campaigns]
  );
  const colCount = isAdmin ? 9 : 8;

  const toggleOne = (id: string, checked: boolean) => {
    setSelectedIds(prev => { const n = new Set(prev); if (checked) n.add(id); else n.delete(id); return n; });
  };
  const togglePageSelection = (checked: boolean) => {
    setSelectedIds(prev => {
      const n = new Set(prev);
      paginatedVoters.forEach(v => { if (checked) n.add(v.id); else n.delete(v.id); });
      return n;
    });
  };
  const handleBulkAssign = async () => {
    if (!firestore || !votersCollectionRef || selectedIds.size === 0 || !bulkCampaign) return;
    setBulkAssigning(true);
    try {
      const campaignId = bulkCampaign === 'none' ? '' : bulkCampaign;
      const batch = writeBatch(firestore);
      selectedIds.forEach(id => batch.update(doc(votersCollectionRef, id), { campaignId }));
      await batch.commit();
      if (currentUser) logAuditEvent(currentUser, 'voter:bulk_campaign', { count: selectedIds.size, campaignId });
      toast({ title: 'Votantes actualizados', description: `${selectedIds.size} votante(s) actualizados.` });
      setSelectedIds(new Set());
      setBulkCampaign("");
    } catch (e) {
      toast({ variant: 'destructive', title: 'Error', description: 'No se pudo asignar la campaña.' });
    } finally {
      setBulkAssigning(false);
    }
  };

  const handleAddNew = () => {
    setSelectedVoter(null)
    setIsFormOpen(true)
  }

  const handleEdit = (voter: Voter) => {
    setSelectedVoter(voter)
    setIsFormOpen(true)
  }

  const confirmDelete = (voter: Voter) => {
    setVoterToDelete(voter)
  }

  const handleDelete = () => {
    if (voterToDelete && votersCollectionRef && currentUser) {
      setDocumentNonBlocking(doc(votersCollectionRef, voterToDelete.id), { status: 'inactivo' }, { merge: true });
      logAuditEvent(currentUser, 'voter:archive', { voterId: voterToDelete.id, name: `${voterToDelete.firstName} ${voterToDelete.lastName}` });
      setVoterToDelete(null)
      toast({
          title: "Votante Archivado",
          description: "El votante ha sido marcado como inactivo.",
      });
    }
  }

  const canConvert = hasPermission('user:create');

  const handleConvertSubmit = async (data: UserFormValues) => {
    if (!voterToConvert || !firestore || !votersCollectionRef || !auth?.currentUser || !currentUser) return;
    setConverting(true);
    try {
      const idToken = await auth.currentUser.getIdToken();
      if (!idToken) throw new Error('Sesión no disponible. Vuelve a iniciar sesión.');
      const result = await createUser(data, idToken, getImpersonatedTenantId());
      if (result.error || !result.uid) throw new Error(result.error || 'No se pudo crear el usuario.');
      // Enlaza el votante con su nueva cuenta: así el Mapa de Red lo muestra como
      // nodo de usuario (con su propia descendencia) y no duplicado como votante.
      setDocumentNonBlocking(doc(votersCollectionRef, voterToConvert.id), { userId: result.uid }, { merge: true });
      logAuditEvent(currentUser, 'voter:convert_user', {
        voterId: voterToConvert.id, uid: result.uid, name: `${data.firstName} ${data.lastName}`,
      });
      toast({
        title: 'Votante convertido en usuario',
        description: `${data.firstName} ${data.lastName} ya tiene acceso y puede traer votantes.`,
      });
      setVoterToConvert(null);
    } catch (e: any) {
      toast({ variant: 'destructive', title: 'Error al convertir', description: e?.message || 'No se pudo convertir el votante en usuario.' });
    } finally {
      setConverting(false);
    }
  };

  const handleFormSubmit = async (data: VoterFormValues, cityName: string, departmentName: string, countryName: string) => {
    if (!firestore || !votersCollectionRef || !currentUser) return;

    try {
        const fullAddress = [data.address, data.vereda, cityName, departmentName, countryName].filter(Boolean).join(', ');
        const geoToken = await auth.currentUser?.getIdToken();
        if (!geoToken) throw new Error('Sesión no disponible. Vuelve a iniciar sesión.');
        const geocodeResult = await geocodeAddress({ address: fullAddress }, geoToken, getImpersonatedTenantId());
        let voterData: Partial<Voter> = { ...data };

        if (geocodeResult && geocodeResult.latitude && geocodeResult.longitude) {
            voterData.latitude = geocodeResult.latitude;
            voterData.longitude = geocodeResult.longitude;
        } else {
            toast({
                variant: "destructive",
                title: "Error de Geocodificación",
                description: "No se pudo obtener la ubicación. El votante se guardará sin coordenadas.",
            });
        }
        
        if (selectedVoter) {
            setDocumentNonBlocking(doc(votersCollectionRef, selectedVoter.id), voterData, { merge: true });
            logAuditEvent(currentUser, 'voter:update', { voterId: selectedVoter.id, name: `${data.firstName} ${data.lastName}` });
        } else {
            const newVoterData = {
                ...voterData,
                status: 'activo' as const,
                registrationDate: new Date().toISOString(),
            };
            const docRef = await addDoc(votersCollectionRef, newVoterData);
            logAuditEvent(currentUser, 'voter:create', { voterId: docRef.id, name: `${data.firstName} ${data.lastName}` });
        }

        toast({
            title: selectedVoter ? "Votante Actualizado" : "Votante Registrado",
            description: `El votante ${data.firstName} ${data.lastName} ha sido guardado exitosamente.`,
        });

    } catch (error) {
        console.error("Error saving voter:", error);
        toast({
            variant: "destructive",
            title: "Error al Guardar",
            description: "No se pudo guardar la información del votante.",
        });
    } finally {
        setIsFormOpen(false);
    }
  };

  const isLoading = currentUserLoading || votersLoading || usersLoading || rolesLoading || listsLoading || citiesLoading;


  return (
    <div className="flex flex-col gap-8">
      <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-3xl font-bold tracking-tight">Registro de Votantes</h1>
          <p className="text-muted-foreground">Administra la información de los votantes.</p>
        </div>
        <Dialog open={isFormOpen} onOpenChange={setIsFormOpen}>
          <Button onClick={handleAddNew}>
            <PlusCircle className="mr-2 h-4 w-4" />
            Registrar Votante
          </Button>
          <DialogContent className="sm:max-w-2xl md:max-w-3xl lg:max-w-4xl h-[90vh] flex flex-col">
            <DialogHeader>
              <DialogTitle>{selectedVoter ? "Editar Votante" : "Registrar Votante"}</DialogTitle>
            </DialogHeader>
            <VoterForm
              voter={selectedVoter}
              promoters={promoters}
              allVoters={votersData || []}
              campaigns={(campaigns || []).filter(c => c.status !== 'Archivada')}
              lists={lists}
              onSubmit={handleFormSubmit}
              onCancel={() => setIsFormOpen(false)}
            />
          </DialogContent>
        </Dialog>
      </div>

      <Card>
        <CardHeader className="flex flex-col md:flex-row items-start md:items-center justify-between gap-4">
            <div className="flex-1">
                <CardTitle>Lista de Votantes</CardTitle>
                <CardDescription>
                    Un listado de todos los votantes registrados en el sistema.
                </CardDescription>
            </div>
            <div className="relative w-full md:w-auto md:min-w-64">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
              <Input
                placeholder="Buscar votante..."
                className="pl-10"
                value={searchQuery}
                onChange={(e) => {
                  setSearchQuery(e.target.value);
                  setCurrentPage(1);
                }}
              />
            </div>
        </CardHeader>
        <CardContent>
          {isAdmin && selectedIds.size > 0 && (
            <div className="mb-4 flex flex-wrap items-center gap-3 rounded-md border bg-muted/50 p-3">
              <span className="text-sm font-medium">{selectedIds.size} seleccionado(s)</span>
              <Select value={bulkCampaign} onValueChange={setBulkCampaign}>
                <SelectTrigger className="h-9 w-full sm:w-64"><SelectValue placeholder="Elegir campaña…" /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="none">Sin campaña (quitar)</SelectItem>
                  {assignableCampaigns.map((c) => <SelectItem key={c.id} value={c.id}>{c.name} ({c.status})</SelectItem>)}
                </SelectContent>
              </Select>
              <Button size="sm" onClick={handleBulkAssign} disabled={!bulkCampaign || bulkAssigning}>
                {bulkAssigning && <Loader2 className="mr-2 h-4 w-4 animate-spin" />} Asignar campaña
              </Button>
              <Button size="sm" variant="ghost" onClick={() => setSelectedIds(new Set())}>Limpiar</Button>
            </div>
          )}
          <div className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  {isAdmin && (
                    <TableHead className="w-[40px]">
                      <Checkbox
                        aria-label="Seleccionar página"
                        checked={paginatedVoters.length > 0 && paginatedVoters.every(v => selectedIds.has(v.id))}
                        onCheckedChange={(checked) => togglePageSelection(!!checked)}
                      />
                    </TableHead>
                  )}
                  <TableHead className="min-w-[150px]">Nombre</TableHead>
                  <TableHead className="min-w-[150px]">Documento</TableHead>
                  <TableHead className="min-w-[120px]">Ciudad</TableHead>
                  <TableHead className="min-w-[120px]">Vereda/Localidad</TableHead>
                  <TableHead className="min-w-[150px]">Promotor</TableHead>
                  <TableHead className="min-w-[140px]">Campaña</TableHead>
                  <TableHead className="min-w-[120px]">Fecha Registro</TableHead>
                  <TableHead className="text-right min-w-[100px]">Acciones</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {isLoading && <TableRow><TableCell colSpan={colCount} className="text-center h-24">Cargando...</TableCell></TableRow>}
                {!isLoading && paginatedVoters.length === 0 && (
                  <TableRow>
                    <TableCell colSpan={colCount} className="text-center py-10">
                      <p className="font-medium">No hay votantes para mostrar.</p>
                      <p className="text-sm text-muted-foreground">
                          {searchQuery ? "Intenta con otra búsqueda." : "Comienza registrando un nuevo votante."}
                      </p>
                    </TableCell>
                  </TableRow>
                )}
                {paginatedVoters.map((voter) => (
                  <TableRow key={voter.id} data-state={selectedIds.has(voter.id) ? 'selected' : undefined}>
                    {isAdmin && (
                      <TableCell>
                        <Checkbox aria-label="Seleccionar votante" checked={selectedIds.has(voter.id)} onCheckedChange={(checked) => toggleOne(voter.id, !!checked)} />
                      </TableCell>
                    )}
                    <TableCell className="font-medium">{`${voter.firstName} ${voter.lastName}`}</TableCell>
                    <TableCell>{`${voter.idType}: ${voter.idNumber}`}</TableCell>
                    <TableCell>{getCityName(voter.cityId)}</TableCell>
                    <TableCell>{voter.vereda}</TableCell>
                    <TableCell>{getPromoterName(voter.promoterId)}</TableCell>
                    <TableCell>{getCampaignName(voter.campaignId)}</TableCell>
                    <TableCell>{format(parseISO(voter.registrationDate), 'yyyy-MM-dd')}</TableCell>
                    <TableCell className="text-right">
                       {canConvert && (
                         <TooltipProvider>
                           <Tooltip>
                             <TooltipTrigger asChild>
                               <Button
                                 variant="ghost"
                                 size="icon"
                                 disabled={!!voter.userId}
                                 onClick={() => setVoterToConvert(voter)}
                               >
                                 <UserPlus className={`h-4 w-4 ${voter.userId ? 'text-muted-foreground' : 'text-primary'}`} />
                               </Button>
                             </TooltipTrigger>
                             <TooltipContent>
                               {voter.userId ? 'Ya es usuario' : 'Convertir en usuario'}
                             </TooltipContent>
                           </Tooltip>
                         </TooltipProvider>
                       )}
                       <Button variant="ghost" size="icon" onClick={() => handleEdit(voter)}>
                        <Edit className="h-4 w-4" />
                      </Button>
                      <AlertDialog open={!!voterToDelete && voterToDelete.id === voter.id} onOpenChange={(open) => !open && setVoterToDelete(null)}>
                        <AlertDialogTrigger asChild>
                           <Button variant="ghost" size="icon" onClick={() => confirmDelete(voter)}>
                            <Trash2 className="h-4 w-4" />
                          </Button>
                        </AlertDialogTrigger>
                        <AlertDialogContent>
                          <AlertDialogHeader>
                            <AlertDialogTitle>¿Estás seguro?</AlertDialogTitle>
                            <AlertDialogDescription>
                               Esta acción no se puede deshacer. Esto marcará al votante como inactivo y no se mostrará en las listas.
                            </AlertDialogDescription>
                          </AlertDialogHeader>
                          <AlertDialogFooter>
                            <AlertDialogCancel onClick={() => setVoterToDelete(null)}>Cancelar</AlertDialogCancel>
                            <AlertDialogAction onClick={handleDelete}>Archivar</AlertDialogAction>
                          </AlertDialogFooter>
                        </AlertDialogContent>
                      </AlertDialog>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        </CardContent>
        <CardFooter className="flex flex-col sm:flex-row items-center justify-between gap-4 pt-4">
          <div className="text-sm text-muted-foreground">
            Página {currentPage} de {totalPages > 0 ? totalPages : 1}
          </div>
          <div className="flex items-center gap-2">
            <Button
              variant="outline"
              size="sm"
              onClick={() => setCurrentPage(prev => Math.max(prev - 1, 1))}
              disabled={currentPage === 1}
            >
              <ChevronLeft className="h-4 w-4" />
              Anterior
            </Button>
            <Button
              variant="outline"
              size="sm"
              onClick={() => setCurrentPage(prev => Math.min(prev + 1, totalPages))}
              disabled={currentPage === totalPages || totalPages === 0}
            >
              Siguiente
              <ChevronRight className="h-4 w-4" />
            </Button>
          </div>
        </CardFooter>
      </Card>

      <Dialog open={!!voterToConvert} onOpenChange={(open) => { if (!open && !converting) setVoterToConvert(null); }}>
        <DialogContent className="sm:max-w-2xl md:max-w-3xl lg:max-w-4xl h-[90vh] flex flex-col">
          <DialogHeader>
            <DialogTitle>Convertir votante en usuario</DialogTitle>
            <DialogDescription>
              Se creará una cuenta de acceso para{' '}
              {voterToConvert ? `${voterToConvert.firstName} ${voterToConvert.lastName}` : ''}. Quedará
              colgando de su promotor en el Mapa de Red y podrá registrar sus propios votantes.
            </DialogDescription>
          </DialogHeader>
          <div className="flex-1 overflow-y-auto pr-1">
            {voterToConvert && (
              <UserForm
                roles={roles || []}
                campaigns={(campaigns || []).filter(c => c.status !== 'Archivada')}
                lists={lists}
                allUsers={users || []}
                initialValues={{
                  firstName: voterToConvert.firstName,
                  lastName: voterToConvert.lastName,
                  idType: voterToConvert.idType,
                  idNumber: voterToConvert.idNumber,
                  phone: voterToConvert.phone ?? '',
                  email: voterToConvert.email ?? '',
                  cityIds: [voterToConvert.cityId],
                  campaignIds: voterToConvert.campaignId ? [voterToConvert.campaignId] : [],
                  parentId: voterToConvert.promoterId,
                }}
                onSubmit={handleConvertSubmit}
                onCancel={() => setVoterToConvert(null)}
              />
            )}
          </div>
        </DialogContent>
      </Dialog>
    </div>
  )
}

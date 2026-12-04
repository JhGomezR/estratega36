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
import { PlusCircle, Edit, Trash2, MapPin, Target, Scan, Loader2, Search, ChevronLeft, ChevronRight, ClipboardPlus, Route } from "lucide-react"
import type { Caseo, CaseoStatusValue, User, Voter, CaseoHistory, ManagedList } from "@/lib/types"
import { CaseoForm, type CaseoFormValues } from "@/components/caseo-form"
import { CaseoMap } from "@/components/caseo-map"
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription as DialogDescriptionModal,
} from "@/components/ui/dialog"
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
  SheetDescription,
  SheetTrigger,
} from "@/components/ui/sheet"
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog"
import { useCollection, useFirestore, useMemoFirebase } from "@/firebase"
import { collection, doc, writeBatch } from "firebase/firestore"
import { addDocumentNonBlocking, setDocumentNonBlocking } from "@/firebase/non-blocking-updates"
import { format } from "date-fns"
import { Badge } from "@/components/ui/badge"
import { useToast } from "@/hooks/use-toast"
import { Avatar, AvatarFallback } from "@/components/ui/avatar"
import { Input } from "@/components/ui/input"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { TaskForm } from "@/components/task-form"
import { usePermissions } from "@/hooks/usePermissions"
import { isPointInPolygon } from "@/lib/geofence"
import { LegalNotice } from "@/components/legal/legal-notice"

const statusLabels: Record<CaseoStatusValue, string> = {
  pendiente: "Pendiente",
  en_curso: "En Curso",
  completada: "Completada",
  desviada: "Desviada",
  en_pausa: "En Pausa",
}

const statusColors: Record<CaseoStatusValue, string> = {
  pendiente: "bg-yellow-500/20 text-yellow-700",
  en_curso: "bg-blue-500/20 text-blue-700",
  completada: "bg-green-500/20 text-green-700",
  desviada: "bg-red-500/20 text-red-700",
  en_pausa: "bg-orange-500/20 text-orange-700",
}

const CASEOS_PER_PAGE = 5;

const CaseoMapDialogContent = ({ caseo, apiKey, voters, getUserName }: { caseo: Caseo | null, apiKey?: string, voters: Voter[], getUserName: (id: string) => string }) => {
  const firestore = useFirestore();
  const historyCollectionRef = useMemoFirebase(() =>
    (firestore && caseo) ? collection(firestore, `caseo/${caseo.id}/history`) : null,
    [firestore, caseo]
  );
  const { data: history, isLoading: historyLoading } = useCollection<CaseoHistory>(historyCollectionRef);

  // Geocerca: si la última posición GPS del agente queda FUERA del polígono del
  // área de barrido, el caseo se marca como 'desviada'. Se reconcilia aquí (al
  // abrir el seguimiento). Para un cambio en tiempo real sin que nadie lo abra
  // haría falta una Cloud Function sobre la escritura de /history.
  React.useEffect(() => {
    if (!firestore || !caseo || caseo.type !== "barrido") return;
    const poly = caseo.area?.polygon;
    if (!poly || poly.length < 3) return;
    if (caseo.status === "desviada" || caseo.status === "completada") return;
    if (!history || history.length === 0) return;
    const sorted = [...history]
      .filter((h) => typeof h.lat === "number" && typeof h.lng === "number")
      .sort((a, b) => (a.timestamp || "").localeCompare(b.timestamp || ""));
    if (sorted.length === 0) return;
    const last = sorted[sorted.length - 1];
    if (!isPointInPolygon({ lat: last.lat, lng: last.lng }, poly)) {
      setDocumentNonBlocking(doc(firestore, "caseo", caseo.id), { status: "desviada" }, { merge: true });
    }
  }, [firestore, caseo, history]);

  if (!caseo) return null;

  return (
    <DialogContent className="max-w-4xl h-[80vh] flex flex-col p-0">
      <DialogHeader className="p-6 pb-4 border-b flex-shrink-0">
        <DialogTitle className="flex items-center gap-2"><MapPin className="h-5 w-5" /> {caseo.name}</DialogTitle>
        <DialogDescriptionModal>Asignado a: {getUserName(caseo.assignedToId)}</DialogDescriptionModal>
      </DialogHeader>
      <div className="flex-1 w-full min-h-0">
        {historyLoading ? (
          <div className="flex items-center justify-center h-full"><Loader2 className="h-8 w-8 animate-spin text-primary" /></div>
        ) : apiKey && voters ? (
          <CaseoMap apiKey={apiKey} caseo={caseo} allVoters={voters} history={history || []} />
        ) : (
          <div className="flex items-center justify-center h-full"><p className="text-muted-foreground">No se puede mostrar el mapa.</p></div>
        )}
      </div>
    </DialogContent>
  );
}

export default function CaseoPage() {
  const firestore = useFirestore()
  const { toast } = useToast()
  const { hasPermission } = usePermissions();

  const caseoCollectionRef = useMemoFirebase(() => (firestore && hasPermission('caseo:read')) ? collection(firestore, 'caseo') : null, [firestore, hasPermission]);
  const usersCollectionRef = useMemoFirebase(() => (firestore && hasPermission('user:read')) ? collection(firestore, 'users') : null, [firestore, hasPermission]);
  const votersCollectionRef = useMemoFirebase(() => (firestore && hasPermission('voter:read')) ? collection(firestore, 'voters') : null, [firestore, hasPermission]);
  const listsCollectionRef = useMemoFirebase(() => firestore ? collection(firestore, `lists`) : null, [firestore]);
  const tasksCollectionRef = useMemoFirebase(() => firestore ? collection(firestore, 'tasks') : null, [firestore]);

  const { data: caseos, isLoading: caseosLoading } = useCollection<Caseo>(caseoCollectionRef)
  const { data: users, isLoading: usersLoading } = useCollection<User>(usersCollectionRef)
  const { data: voters, isLoading: votersLoading } = useCollection<Voter>(votersCollectionRef)
  const { data: managedLists, isLoading: listsLoading } = useCollection<ManagedList>(listsCollectionRef);

  const [selectedCaseo, setSelectedCaseo] = React.useState<Caseo | null>(null)
  const [caseoToView, setCaseoToView] = React.useState<Caseo | null>(null)
  const [isFormOpen, setIsFormOpen] = React.useState(false)
  const [caseoToDelete, setCaseoToDelete] = React.useState<Caseo | null>(null)

  const [searchQuery, setSearchQuery] = React.useState("");
  const [currentPage, setCurrentPage] = React.useState(1);
  const [filters, setFilters] = React.useState({
    status: 'all',
    type: 'all',
  });

  const [isTaskFormOpen, setIsTaskFormOpen] = React.useState(false);
  const [caseoForTask, setCaseoForTask] = React.useState<Caseo | null>(null);

  const apiKey = process.env.NEXT_PUBLIC_GOOGLE_MAPS_API_KEY;

  const lists = React.useMemo(() => {
    const listsMap: Record<string, ManagedList | undefined> = {};
    if (managedLists) {
      managedLists.forEach(list => {
        listsMap[list.id] = list;
      });
    }
    return listsMap;
  }, [managedLists]);

  const handleFilterChange = (filterName: keyof typeof filters, value: string) => {
    setFilters(prev => ({ ...prev, [filterName]: value }));
    setCurrentPage(1);
  };

  const getUserName = React.useCallback((userId: string) => {
    const user = users?.find(u => u.id === userId)
    return user ? `${user.firstName} ${user.lastName}` : "N/A"
  }, [users]);

  const filteredCaseos = React.useMemo(() => {
    if (!caseos) return [];

    return caseos.filter(caseo => {
      if (caseo.status_caseo === 'inactivo') {
        return false;
      }

      const lowercasedQuery = searchQuery.toLowerCase();
      const searchMatch = searchQuery.length > 0
        ? caseo.name.toLowerCase().includes(lowercasedQuery) ||
          getUserName(caseo.assignedToId).toLowerCase().includes(lowercasedQuery)
        : true;

      const statusMatch = filters.status !== 'all'
        ? caseo.status === filters.status
        : true;

      const typeMatch = filters.type !== 'all'
        ? caseo.type === filters.type
        : true;

      return searchMatch && statusMatch && typeMatch;
    });
  }, [caseos, searchQuery, filters, getUserName]);

  const paginatedCaseos = React.useMemo(() => {
    const startIndex = (currentPage - 1) * CASEOS_PER_PAGE;
    return filteredCaseos.slice(startIndex, startIndex + CASEOS_PER_PAGE);
  }, [filteredCaseos, currentPage]);

  const totalPages = Math.ceil(filteredCaseos.length / CASEOS_PER_PAGE);

  const handleAddNew = () => {
    setSelectedCaseo(null)
    setIsFormOpen(true)
  }

  const handleEdit = (caseo: Caseo) => {
    setSelectedCaseo(caseo)
    setIsFormOpen(true)
  }

  const handleView = (caseo: Caseo) => {
    if (!apiKey) {
      toast({
        variant: "destructive",
        title: "API Key Faltante",
        description: "Se necesita una clave de API de Google Maps para ver el mapa del caseo.",
      });
      return;
    }
    setCaseoToView(caseo)
  }

  const confirmDelete = (caseo: Caseo) => {
    setCaseoToDelete(caseo)
  }

  const handleDelete = () => {
    if (caseoToDelete && caseoCollectionRef) {
      setDocumentNonBlocking(doc(caseoCollectionRef, caseoToDelete.id), { status_caseo: 'inactivo' }, { merge: true })
      toast({ title: "Caseo Archivado", description: `El caseo "${caseoToDelete.name}" ha sido archivado.` })
      setCaseoToDelete(null)
    }
  }

  const handleFormSubmit = async (data: CaseoFormValues) => {
    if (!firestore || !caseoCollectionRef) return;
    setIsFormOpen(false);

    const { assignedToIds, area, voterIds, ...rest } = data;

    if (selectedCaseo) {
      // Edición de un único caseo.
      const caseoDocRef = doc(caseoCollectionRef, selectedCaseo.id);
      setDocumentNonBlocking(caseoDocRef, {
        ...rest,
        assignedToId: assignedToIds[0],
        voterIds: data.type === 'puntos' ? voterIds : [],
        area: data.type === 'barrido' ? area : null,
      }, { merge: true });
      toast({ title: "Caseo Actualizado", description: `El caseo "${data.name}" ha sido guardado.` });
    } else {
      // Creación de uno o varios caseos (uno por usuario asignado).
      const batch = writeBatch(firestore);
      assignedToIds.forEach(userId => {
        const newCaseoRef = doc(caseoCollectionRef);
        batch.set(newCaseoRef, {
          ...rest,
          voterIds: data.type === 'puntos' ? voterIds : [],
          area: data.type === 'barrido' ? area : null,
          assignedToId: userId,
          assignedAt: new Date().toISOString(),
          status_caseo: 'activo',
        });
      });

      try {
        await batch.commit();
        toast({
          title: `Caseo(s) Creado(s)`,
          description: `Se ha asignado el caseo a ${assignedToIds.length} usuario(s).`,
        });
      } catch (error) {
        console.error("Error creating caseos:", error);
        toast({
          variant: 'destructive',
          title: 'Error al Crear Caseos',
          description: 'No se pudieron guardar los caseos. Por favor, inténtalo de nuevo.',
        });
      }
    }
  };

  const handleOpenTaskForm = (caseo: Caseo) => {
    setCaseoForTask(caseo);
    setIsTaskFormOpen(true);
  };

  const handleTaskFormSubmit = (data: any) => {
    if (tasksCollectionRef) {
      addDocumentNonBlocking(tasksCollectionRef, { ...data, startDate: format(new Date(), "yyyy-MM-dd") });
      toast({
        title: "Tarea Creada",
        description: `Se ha creado una nueva tarea para el caseo "${caseoForTask?.name}".`
      });
    }
    setIsTaskFormOpen(false);
    setCaseoForTask(null);
  };

  const getUserInitials = (userId: string) => {
    const user = users?.find(u => u.id === userId);
    if (!user) return 'N/A';
    return `${user.firstName.charAt(0)}${user.lastName.charAt(0)}`
  }

  const filtersActive =
    searchQuery.length > 0 || filters.status !== "all" || filters.type !== "all";
  const noCaseosAtAll = !caseosLoading && filteredCaseos.length === 0 && !filtersActive;

  return (
    <div className="flex flex-col gap-8">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-3xl font-bold tracking-tight">Caseo</h1>
          <p className="text-muted-foreground">Planifica y asigna rutas de casa a casa para tu equipo de campo.</p>
        </div>
        <Sheet open={isFormOpen} onOpenChange={setIsFormOpen}>
          <SheetTrigger asChild>
            <Button id="new-caseo-button" onClick={handleAddNew} disabled={!hasPermission('caseo:create')}>
              <PlusCircle className="mr-2 h-4 w-4" />
              Nuevo Caseo
            </Button>
          </SheetTrigger>
          <SheetContent side="right" className="w-full sm:max-w-xl md:max-w-2xl lg:max-w-3xl p-0 overflow-hidden">
            <div className="flex flex-col h-full min-h-0">
              <SheetHeader className="px-6 pt-6 pb-4 border-b">
                <SheetTitle>{selectedCaseo ? 'Editar Caseo' : 'Crear Nuevo Caseo'}</SheetTitle>
                <SheetDescription>
                  Configura la ruta, asigna usuarios y define los votantes (puntos) o el área (barrido).
                </SheetDescription>
              </SheetHeader>
              <CaseoForm
                caseo={selectedCaseo}
                users={users || []}
                voters={voters || []}
                onSubmit={handleFormSubmit}
                onCancel={() => setIsFormOpen(false)}
                apiKey={apiKey}
              />
            </div>
          </SheetContent>
        </Sheet>
      </div>

      <LegalNotice />

      <Card>
        <CardHeader className="flex flex-row items-center justify-between">
          <div>
            <CardTitle>Caseos Asignados</CardTitle>
            <CardDescription>
              Listado de todas las rutas de casa a casa planificadas.
            </CardDescription>
          </div>
          <div id="caseo-filters-container" className="flex items-center gap-2">
            <div className="relative">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
              <Input
                placeholder="Buscar por caseo o usuario..."
                className="pl-10 w-64"
                value={searchQuery}
                onChange={(e) => {
                  setSearchQuery(e.target.value);
                  setCurrentPage(1);
                }}
              />
            </div>
            <Select value={filters.status} onValueChange={(value) => handleFilterChange('status', value)}>
              <SelectTrigger className="w-[180px]">
                <SelectValue placeholder="Filtrar por estado" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">Todos los Estados</SelectItem>
                {Object.keys(statusLabels).map(status => (
                  <SelectItem key={status} value={status} className="capitalize">{statusLabels[status as CaseoStatusValue]}</SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Select value={filters.type} onValueChange={(value) => handleFilterChange('type', value)}>
              <SelectTrigger className="w-[180px]">
                <SelectValue placeholder="Filtrar por tipo" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">Todos los Tipos</SelectItem>
                <SelectItem value="puntos">Por Puntos</SelectItem>
                <SelectItem value="barrido">De Barrido</SelectItem>
              </SelectContent>
            </Select>
          </div>
        </CardHeader>
        <CardContent id="caseo-table-container" className="pt-0">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Nombre del Caseo</TableHead>
                <TableHead>Tipo</TableHead>
                <TableHead>Asignado a</TableHead>
                <TableHead>Estado</TableHead>
                <TableHead>Puntos/Área</TableHead>
                <TableHead>Fecha Asignación</TableHead>
                <TableHead className="text-right">Acciones</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {caseosLoading ? (
                <TableRow>
                  <TableCell colSpan={7} className="h-32 text-center">
                    <div className="flex flex-col items-center justify-center gap-2 text-muted-foreground">
                      <Loader2 className="h-6 w-6 animate-spin" />
                      <span className="text-sm">Cargando caseos...</span>
                    </div>
                  </TableCell>
                </TableRow>
              ) : noCaseosAtAll ? (
                <TableRow>
                  <TableCell colSpan={7} className="h-64">
                    <div className="flex flex-col items-center justify-center gap-3 text-center">
                      <div className="flex h-14 w-14 items-center justify-center rounded-full bg-muted">
                        <Route className="h-7 w-7 text-muted-foreground" />
                      </div>
                      <div>
                        <p className="font-medium">Aún no hay caseos</p>
                        <p className="text-sm text-muted-foreground">
                          Crea tu primera ruta de casa a casa para asignarla a tu equipo de campo.
                        </p>
                      </div>
                      <Button onClick={handleAddNew} disabled={!hasPermission('caseo:create')}>
                        <PlusCircle className="mr-2 h-4 w-4" />
                        Crear primer caseo
                      </Button>
                    </div>
                  </TableCell>
                </TableRow>
              ) : !paginatedCaseos || paginatedCaseos.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={7} className="h-24 text-center">No se encontraron caseos con los filtros actuales.</TableCell>
                </TableRow>
              ) : (
                paginatedCaseos.map((caseo) => (
                  <TableRow key={caseo.id}>
                    <TableCell className="font-medium">{caseo.name}</TableCell>
                    <TableCell>
                      <div className="flex items-center gap-2 capitalize">
                        {caseo.type === 'puntos' ? <Target className="h-4 w-4 text-blue-500" /> : <Scan className="h-4 w-4 text-purple-500" />}
                        {caseo.type === 'puntos' ? 'Por Puntos' : 'De Barrido'}
                      </div>
                    </TableCell>
                    <TableCell>
                      <div className="flex items-center gap-2">
                        <Avatar className="h-6 w-6 text-xs">
                          <AvatarFallback>{getUserInitials(caseo.assignedToId)}</AvatarFallback>
                        </Avatar>
                        <span>{getUserName(caseo.assignedToId)}</span>
                      </div>
                    </TableCell>
                    <TableCell>
                      <Badge className={statusColors[caseo.status]}>{statusLabels[caseo.status]}</Badge>
                    </TableCell>
                    <TableCell>{caseo.type === 'puntos' ? `${caseo.voterIds?.length ?? 0} votantes` : "1 área"}</TableCell>
                    <TableCell>{caseo.assignedAt ? format(new Date(caseo.assignedAt), "dd/MM/yyyy") : "—"}</TableCell>
                    <TableCell className="text-right">
                      <Button variant="ghost" size="icon" onClick={() => handleOpenTaskForm(caseo)} disabled={caseo.type !== 'barrido' || !hasPermission('task:create')}>
                        <ClipboardPlus className="h-4 w-4" />
                      </Button>
                      <Button variant="ghost" size="icon" onClick={() => handleView(caseo)} disabled={!hasPermission('caseo:read')}>
                        <MapPin className="h-4 w-4" />
                      </Button>
                      <Button variant="ghost" size="icon" onClick={() => handleEdit(caseo)} disabled={!hasPermission('caseo:update')}>
                        <Edit className="h-4 w-4" />
                      </Button>
                      <Button variant="ghost" size="icon" className="text-destructive" onClick={() => confirmDelete(caseo)} disabled={!hasPermission('caseo:delete')}>
                        <Trash2 className="h-4 w-4" />
                      </Button>
                    </TableCell>
                  </TableRow>
                ))
              )}
            </TableBody>
          </Table>
        </CardContent>
        <CardFooter className="flex items-center justify-between pt-4">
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

      {hasPermission('caseo:read') && <Dialog open={!!caseoToView} onOpenChange={(open) => !open && setCaseoToView(null)}>
        <CaseoMapDialogContent caseo={caseoToView} apiKey={apiKey} voters={voters || []} getUserName={getUserName} />
      </Dialog>}

      {hasPermission('task:create') && <Sheet open={isTaskFormOpen} onOpenChange={setIsTaskFormOpen}>
        <SheetContent className="w-full sm:max-w-[600px] p-0 overflow-hidden">
          <div className="flex flex-col h-full min-h-0">
            <SheetHeader className="p-6 pb-4 border-b">
              <SheetTitle>Crear Tarea para Caseo</SheetTitle>
              <SheetDescription>
                Se creará una nueva tarea basada en el caseo de barrido seleccionado.
              </SheetDescription>
            </SheetHeader>
            <div className="flex-1 overflow-y-auto">
              <TaskForm
                task={caseoForTask ? ({
                  title: `Caseo de barrido: ${caseoForTask.name}`,
                  description: `Completar el área de barrido definida en el caseo '${caseoForTask.name}'.`,
                  assignedToId: caseoForTask.assignedToId,
                } as any) : null}
                users={users || []}
                lists={lists}
                onSubmit={handleTaskFormSubmit}
                onCancel={() => setIsTaskFormOpen(false)}
              />
            </div>
          </div>
        </SheetContent>
      </Sheet>}

      <AlertDialog open={!!caseoToDelete} onOpenChange={(open) => !open && setCaseoToDelete(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>¿Estás seguro de archivar este caseo?</AlertDialogTitle>
            <AlertDialogDescription>
              Esta acción marcará el caseo como inactivo y lo ocultará de esta lista. Aún podrás verlo en la base de datos.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancelar</AlertDialogCancel>
            <AlertDialogAction onClick={handleDelete}>Archivar</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

    </div>
  )
}

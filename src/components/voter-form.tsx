
"use client"
import * as React from "react"
import { useForm } from "react-hook-form"
import { zodResolver } from "@hookform/resolvers/zod"
import { z } from "zod"
import type { Voter, City, User, ManagedList, Country, Department, Campaign } from "@/lib/types"
import { Button } from "@/components/ui/button"
import {
  Form,
  FormControl,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from "@/components/ui/form"
import { Input } from "@/components/ui/input"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { useUser, useCollection, useFirestore, useMemoFirebase } from "@/firebase"
import { usePermissions } from "@/hooks/usePermissions"
import { resolveMasking, maskPhoneValue, maskEmailValue, maskIdNumberValue } from "@/lib/pii-mask"
import { collection } from "firebase/firestore"
import { Loader2, Lock } from "lucide-react"
import { ScrollArea } from "./ui/scroll-area"
import { Checkbox } from "@/components/ui/checkbox"
import { Textarea } from "@/components/ui/textarea"

// El dedupe de documento/teléfono ya NO se hace en el cliente (los valores van
// cifrados y el navegador no los tiene): lo valida la Server Action `saveVoter`
// por índice ciego al guardar. Documento y teléfono se exigen solo cuando el
// rol puede verlos/editarlos (en edición enmascarada quedan opcionales = "sin
// cambios").
const getVoterFormSchema = (opts: { idRequired: boolean; phoneRequired: boolean }) => z.object({
  firstName: z.string()
    .min(2, "El nombre debe tener al menos 2 caracteres.")
    .regex(/^[a-zA-ZáéíóúÁÉÍÓÚñÑüÜ]+(?: [a-zA-ZáéíóúÁÉÍÓÚñÑüÜ]+)*$/, "El nombre solo puede contener letras y un espacio entre palabras."),
  lastName: z.string()
    .min(2, "El apellido debe tener al menos 2 caracteres.")
    .regex(/^[a-zA-ZáéíóúÁÉÍÓÚñÑüÜ]+(?: [a-zA-ZáéíóúÁÉÍÓÚñÑüÜ]+)*$/, "El apellido solo puede contener letras y un espacio entre palabras."),
  age: z.preprocess(
    (val) => (val === '' ? NaN : parseInt(String(val), 10)),
    z.number({ required_error: "La edad es requerida.", invalid_type_error: "La edad debe ser un número."})
      .int()
      .min(18, "El votante debe ser mayor de edad (18 años).")
      .max(120, "La edad no es válida.")
  ),
  idType: z.string({ required_error: "Debe seleccionar un tipo de documento." }).min(1, "Debe seleccionar un tipo de documento."),
  idNumber: z.string(),
  email: z.string().email("El correo electrónico no es válido.").optional().or(z.literal('')),
  phone: z.string(),
  countryId: z.string({ required_error: "Debe seleccionar un país." }).min(1, "Debe seleccionar un país."),
  departmentId: z.string({ required_error: "Debe seleccionar un departamento." }).min(1, "Debe seleccionar un departamento."),
  cityId: z.string({ required_error: "Debe seleccionar una ciudad." }).min(1, "Debe seleccionar una ciudad."),
  vereda: z.string().min(2, "La vereda o localidad es requerida."),
  address: z.string().min(5, "La dirección es requerida."),
  sector: z.string({ required_error: "El sector de trabajo es obligatorio." }).min(1, "El sector de trabajo es obligatorio."),
  promoterId: z.string().optional(),
  campaignId: z.string().optional(),
  // Consentimiento del titular (manejo especial/político): OBLIGATORIO.
  consentAccepted: z.boolean().refine((v) => v === true, {
    message: "Debes registrar que el titular autorizó el tratamiento de sus datos.",
  }),
  // Reclamo / solicitud de baja en trámite.
  claimStatus: z.enum(['ninguno', 'reclamo', 'resuelto']),
  claimNote: z.string().max(500, "Máximo 500 caracteres.").optional().or(z.literal('')),
}).superRefine((data, ctx) => {
    if (opts.idRequired && !/^[a-zA-Z0-9]{5,}$/.test((data.idNumber || '').trim())) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "El número de documento es requerido (mín. 5, solo letras y números).",
        path: ["idNumber"],
      });
    }
    if (opts.phoneRequired && !/^\d{10}$/.test((data.phone || '').trim())) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "El celular debe contener exactamente 10 números.",
        path: ["phone"],
      });
    }
});


export type VoterFormValues = z.infer<ReturnType<typeof getVoterFormSchema>>;

interface VoterFormProps {
  voter?: Voter | null;
  promoters: User[];
  /** Ya no se usa para dedupe (se hace en servidor); se conserva por compat. */
  allVoters?: Voter[];
  campaigns: Campaign[];
  lists: Record<string, ManagedList | undefined>;
  /** Documento/teléfono en claro, revelados por el servidor para roles autorizados (edición). */
  initialIdNumber?: string;
  initialPhone?: string;
  onSubmit: (data: VoterFormValues, cityName: string, departmentName: string, countryName: string) => void;
  onCancel: () => void;
}

export function VoterForm({ voter, promoters, campaigns, lists, initialIdNumber, initialPhone, onSubmit, onCancel }: VoterFormProps) {
  const firestore = useFirestore();
  const { user: currentUser } = useUser();
  const { role, isAdmin } = usePermissions();
  const [isSaving, setIsSaving] = React.useState(false);

  // Enmascaramiento de PII en pantalla: por rol (default enmascarado) y, si el
  // votante tiene reclamo en trámite, para TODOS (bloqueo de uso). Solo aplica al
  // EDITAR un votante existente; al crear se capturan los datos normalmente.
  // El DOCUMENTO (cédula) es más sensible: solo los administradores lo ven/editan.
  const reclamoMask = voter?.claimStatus === 'reclamo';
  const masking = resolveMasking(role, isAdmin);
  const phoneMasked = !!voter && (masking.maskPhone || reclamoMask);
  const emailMasked = !!voter && (masking.maskEmail || reclamoMask);
  const idMasked = !!voter && (!isAdmin || reclamoMask);

  // Documento/teléfono van cifrados: valores en claro solo si el servidor los
  // reveló (roles autorizados). Máscaras para mostrar sin descifrar.
  const idInitial = initialIdNumber ?? "";
  const phoneInitial = initialPhone ?? "";
  const idDisplayMask = voter?.idNumberMask ?? maskIdNumberValue(voter?.idNumber);
  const phoneDisplayMask = voter?.phoneMask ?? maskPhoneValue(voter?.phone);

  const voterFormSchema = React.useMemo(
    () => getVoterFormSchema({ idRequired: !idMasked, phoneRequired: !phoneMasked }),
    [idMasked, phoneMasked]
  );

  const form = useForm<VoterFormValues>({
    resolver: zodResolver(voterFormSchema),
    mode: "onTouched",
    defaultValues: {
      firstName: voter?.firstName ?? "",
      lastName: voter?.lastName ?? "",
      age: voter?.age ?? 18,
      idType: voter?.idType ?? "",
      idNumber: idInitial,
      email: voter?.email ?? "",
      phone: phoneInitial,
      countryId: voter?.countryId ?? "",
      departmentId: voter?.departmentId ?? "",
      cityId: voter?.cityId ?? "",
      vereda: voter?.vereda ?? "",
      address: voter?.address ?? "",
      sector: voter?.sector ?? "",
      promoterId: voter?.promoterId ?? currentUser?.uid,
      campaignId: voter?.campaignId ?? "",
      consentAccepted: voter?.consentAccepted ?? false,
      claimStatus: voter?.claimStatus ?? 'ninguno',
      claimNote: voter?.claimNote ?? "",
    },
  });
  
  const selectedCountryId = form.watch("countryId");
  const selectedDepartmentId = form.watch("departmentId");

  // El dedupe de documento/teléfono lo valida la Server Action `saveVoter` al
  // guardar (índice ciego en servidor); aquí ya no se compara en el cliente
  // porque los valores van cifrados.

  const countriesRef = useMemoFirebase(() => firestore ? collection(firestore, 'countries') : null, [firestore]);
  const { data: countries, isLoading: countriesLoading } = useCollection<Country>(countriesRef);

  const departmentsRef = useMemoFirebase(() => (firestore && selectedCountryId) ? collection(firestore, `countries/${selectedCountryId}/departments`) : null, [firestore, selectedCountryId]);
  const { data: departments, isLoading: departmentsLoading } = useCollection<Department>(departmentsRef);

  const citiesRef = useMemoFirebase(() => (firestore && selectedCountryId && selectedDepartmentId) ? collection(firestore, `countries/${selectedCountryId}/departments/${selectedDepartmentId}/cities`) : null, [firestore, selectedCountryId, selectedDepartmentId]);
  const { data: cities, isLoading: citiesLoading } = useCollection<City>(citiesRef);

  React.useEffect(() => {
    if (voter) {
        form.reset({
            ...voter,
            idNumber: idInitial,
            phone: phoneInitial,
            countryId: voter.countryId || "",
            departmentId: voter.departmentId || "",
            cityId: voter.cityId || "",
            sector: voter.sector || "",
            age: voter.age || 18,
            consentAccepted: voter.consentAccepted ?? false,
            claimStatus: voter.claimStatus ?? 'ninguno',
            claimNote: voter.claimNote ?? "",
        });
    }
  }, [voter, form, idInitial, phoneInitial]);

  React.useEffect(() => {
    if (form.getValues('countryId') !== selectedCountryId) {
        form.setValue('departmentId', '');
        form.setValue('cityId', '');
    }
  }, [selectedCountryId, form]);

   React.useEffect(() => {
    if (form.getValues('departmentId') !== selectedDepartmentId) {
        form.setValue('cityId', '');
    }
  }, [selectedDepartmentId, form]);

  async function handleFormSubmit(data: VoterFormValues) {
    setIsSaving(true);
    const countryName = countries?.find(c => c.id === data.countryId)?.name || '';
    const departmentName = departments?.find(d => d.id === data.departmentId)?.name || '';
    const cityName = cities?.find(c => c.id === data.cityId)?.name || '';
    
    try {
        await onSubmit(data, cityName, departmentName, countryName);
    } finally {
        setIsSaving(false);
    }
  }

  return (
    <Form {...form}>
      <form onSubmit={form.handleSubmit(handleFormSubmit)} className="flex flex-col h-full">
        <ScrollArea className="flex-1 max-h-[75vh] p-1 pr-4">
          <div className="space-y-6 p-6">
            <FormField
              control={form.control}
              name="campaignId"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>Campaña</FormLabel>
                  <Select onValueChange={(v) => field.onChange(v === "none" ? "" : v)} value={field.value || "none"}>
                    <FormControl>
                      <SelectTrigger><SelectValue placeholder="Sin campaña" /></SelectTrigger>
                    </FormControl>
                    <SelectContent>
                      <SelectItem value="none">Sin campaña</SelectItem>
                      {campaigns.map((c) => (
                        <SelectItem key={c.id} value={c.id}>{c.name} ({c.status})</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  <FormMessage />
                </FormItem>
              )}
            />
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <FormField
                control={form.control}
                name="firstName"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>Nombres</FormLabel>
                    <FormControl>
                      <Input placeholder="Ej: Ana" {...field} />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />
              <FormField
                control={form.control}
                name="lastName"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>Apellidos</FormLabel>
                    <FormControl>
                      <Input placeholder="Ej: García" {...field} />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
               <FormField
                control={form.control}
                name="age"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>Edad</FormLabel>
                    <FormControl>
                      <Input type="number" {...field} onChange={e => field.onChange(e.target.value)} />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />
              <FormField
                control={form.control}
                name="idType"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>Tipo de Documento</FormLabel>
                    <Select onValueChange={field.onChange} defaultValue={field.value}>
                      <FormControl>
                        <SelectTrigger>
                          <SelectValue placeholder="Selecciona un tipo" />
                        </SelectTrigger>
                      </FormControl>
                      <SelectContent>
                        {lists.identificationTypes?.items?.map(type => (
                          <SelectItem key={type} value={type} className="capitalize">
                            {type.replace(/_/g, ' ')}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                    <FormMessage />
                  </FormItem>
                )}
              />
              <FormField
                control={form.control}
                name="idNumber"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>Número de Documento</FormLabel>
                    <FormControl>
                    {idMasked ? (
                      <Input readOnly disabled className="font-mono" value={idDisplayMask || "—"} />
                    ) : (
                      <Input placeholder="Ej: 123456789" {...field} />
                    )}
                    </FormControl>
                    {idMasked && (
                      <p className="flex items-center gap-1 text-xs text-muted-foreground">
                        <Lock className="h-3 w-3" /> Documento cifrado. Solo un administrador puede verlo/editarlo.
                      </p>
                    )}
                    <FormMessage />
                  </FormItem>
                )}
              />
            </div>
            
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <FormField
                    control={form.control}
                    name="email"
                    render={({ field }) => (
                    <FormItem>
                        <FormLabel>Correo Electrónico (Opcional)</FormLabel>
                        <FormControl>
                        {emailMasked ? (
                          <Input
                            readOnly
                            disabled
                            className="font-mono"
                            value={maskEmailValue(voter?.email) || "—"}
                          />
                        ) : (
                          <Input type="email" placeholder="ejemplo@correo.com" {...field} />
                        )}
                        </FormControl>
                        {emailMasked && (
                          <p className="flex items-center gap-1 text-xs text-muted-foreground">
                            <Lock className="h-3 w-3" /> Dato enmascarado por tu rol.
                          </p>
                        )}
                        <FormMessage />
                    </FormItem>
                    )}
                />
                <FormField
                    control={form.control}
                    name="phone"
                    render={({ field }) => (
                    <FormItem>
                        <FormLabel>Celular</FormLabel>
                        <FormControl>
                        {phoneMasked ? (
                          <Input
                            readOnly
                            disabled
                            className="font-mono"
                            value={phoneDisplayMask || "—"}
                          />
                        ) : (
                          <Input placeholder="Ej: 3001234567" {...field} />
                        )}
                        </FormControl>
                        {phoneMasked && (
                          <p className="flex items-center gap-1 text-xs text-muted-foreground">
                            <Lock className="h-3 w-3" /> Dato enmascarado por tu rol.
                          </p>
                        )}
                        <FormMessage />
                    </FormItem>
                    )}
                />
            </div>
            
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                <FormField
                  control={form.control}
                  name="countryId"
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>País</FormLabel>
                      <Select onValueChange={field.onChange} value={field.value}>
                        <FormControl>
                          <SelectTrigger>
                            <SelectValue placeholder={countriesLoading ? "Cargando..." : "Selecciona país"} />
                          </SelectTrigger>
                        </FormControl>
                        <SelectContent>
                          {countries?.map(country => <SelectItem key={country.id} value={country.id}>{country.name}</SelectItem>)}
                        </SelectContent>
                      </Select>
                      <FormMessage />
                    </FormItem>
                  )}
                />
                <FormField
                  control={form.control}
                  name="departmentId"
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>Departamento</FormLabel>
                      <Select onValueChange={field.onChange} value={field.value} disabled={!selectedCountryId || departmentsLoading}>
                        <FormControl>
                          <SelectTrigger>
                            <SelectValue placeholder={departmentsLoading ? "Cargando..." : "Selecciona dpto."} />
                          </SelectTrigger>
                        </FormControl>
                        <SelectContent>
                          {departments?.map(dept => <SelectItem key={dept.id} value={dept.id}>{dept.name}</SelectItem>)}
                        </SelectContent>
                      </Select>
                      <FormMessage />
                    </FormItem>
                  )}
                />
                <FormField
                    control={form.control}
                    name="cityId"
                    render={({ field }) => (
                      <FormItem>
                        <FormLabel>Ciudad/Municipio</FormLabel>
                        <Select onValueChange={field.onChange} value={field.value} disabled={!selectedDepartmentId || citiesLoading}>
                          <FormControl>
                            <SelectTrigger>
                              <SelectValue placeholder={citiesLoading ? "Cargando..." : "Selecciona ciudad"} />
                            </SelectTrigger>
                          </FormControl>
                          <SelectContent>
                            {cities?.map(city => (
                              <SelectItem key={city.id} value={city.id}>
                                {city.name}
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                        <FormMessage />
                      </FormItem>
                    )}
                  />
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <FormField
                  control={form.control}
                  name="vereda"
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>Vereda / Localidad</FormLabel>
                      <FormControl>
                        <Input placeholder="Ej: Chapinero" {...field} />
                      </FormControl>
                      <FormMessage />
                    </FormItem>
                  )}
                />
                <FormField
                    control={form.control}
                    name="address"
                    render={({ field }) => (
                    <FormItem>
                        <FormLabel>Dirección</FormLabel>
                        <FormControl>
                        <Input placeholder="Ej: Calle 50 # 20-30" {...field} />
                        </FormControl>
                        <FormMessage />
                    </FormItem>
                    )}
                />
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <FormField
                    control={form.control}
                    name="sector"
                    render={({ field }) => (
                        <FormItem>
                            <FormLabel>Sector de Trabajo</FormLabel>
                            <Select onValueChange={field.onChange} defaultValue={field.value}>
                                <FormControl>
                                    <SelectTrigger>
                                        <SelectValue placeholder="Selecciona un sector" />
                                    </SelectTrigger>
                                </FormControl>
                                <SelectContent>
                                    {lists.sectors?.items?.map(sector => (
                                        <SelectItem key={sector} value={sector}>
                                            {sector}
                                        </SelectItem>
                                    ))}
                                </SelectContent>
                            </Select>
                            <FormMessage />
                        </FormItem>
                    )}
                />
                <FormField
                    control={form.control}
                    name="promoterId"
                    render={({ field }) => (
                    <FormItem>
                        <FormLabel>Promotor Asignado</FormLabel>
                        <Select onValueChange={field.onChange} defaultValue={field.value}>
                        <FormControl>
                            <SelectTrigger>
                            <SelectValue placeholder="Selecciona un promotor" />
                            </SelectTrigger>
                        </FormControl>
                        <SelectContent>
                            {promoters.map(promoter => (
                            <SelectItem key={promoter.id} value={promoter.id}>
                                {`${promoter.firstName} ${promoter.lastName}`}
                            </SelectItem>
                            ))}
                        </SelectContent>
                        </Select>
                        <FormMessage />
                    </FormItem>
                    )}
                />
            </div>

            {/* Reclamo / baja en trámite: al marcar "Reclamo", el votante pasa a
                inactivo, se excluye de mensajería/segmentación y su PII se enmascara. */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 rounded-lg border p-4">
                <FormField
                    control={form.control}
                    name="claimStatus"
                    render={({ field }) => (
                        <FormItem>
                            <FormLabel>Reclamo / solicitud de baja</FormLabel>
                            <Select onValueChange={field.onChange} value={field.value}>
                                <FormControl>
                                    <SelectTrigger><SelectValue /></SelectTrigger>
                                </FormControl>
                                <SelectContent>
                                    <SelectItem value="ninguno">Sin reclamo</SelectItem>
                                    <SelectItem value="reclamo">Reclamo en trámite</SelectItem>
                                    <SelectItem value="resuelto">Resuelto</SelectItem>
                                </SelectContent>
                            </Select>
                            <p className="text-xs text-muted-foreground">
                                "Reclamo en trámite" inactiva al votante, lo excluye de envíos y enmascara sus datos.
                            </p>
                            <FormMessage />
                        </FormItem>
                    )}
                />
                <FormField
                    control={form.control}
                    name="claimNote"
                    render={({ field }) => (
                        <FormItem>
                            <FormLabel>Nota del reclamo (opcional)</FormLabel>
                            <FormControl>
                                <Textarea rows={2} placeholder="Motivo o referencia del reclamo…" {...field} />
                            </FormControl>
                            <FormMessage />
                        </FormItem>
                    )}
                />
            </div>

            {/* Consentimiento del titular: OBLIGATORIO para registrar datos de
                manejo especial (políticos). Casilla NO premarcada en altas nuevas. */}
            <FormField
                control={form.control}
                name="consentAccepted"
                render={({ field }) => (
                    <FormItem className="flex flex-row items-start gap-3 rounded-lg border p-4">
                        <FormControl>
                            <Checkbox checked={field.value} onCheckedChange={field.onChange} className="mt-1" />
                        </FormControl>
                        <div className="space-y-1 leading-snug">
                            <FormLabel className="font-normal">
                                Declaro que el titular <strong>autorizó</strong> el tratamiento de sus datos personales
                                (de manejo especial / políticos), de forma previa, expresa e informada, conforme a la
                                política de tratamiento de datos de la campaña.
                            </FormLabel>
                            <FormMessage />
                        </div>
                    </FormItem>
                )}
            />
          </div>
        </ScrollArea>
        <div className="flex justify-end gap-2 p-6 pt-4 border-t mt-auto">
          <Button type="button" variant="outline" onClick={onCancel} disabled={isSaving}>
            Cancelar
          </Button>
          <Button type="submit" disabled={isSaving}>
            {isSaving && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
            {isSaving ? "Guardando..." : "Guardar Votante"}
          </Button>
        </div>
      </form>
    </Form>
  )
}

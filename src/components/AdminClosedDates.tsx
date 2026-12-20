import { useState } from "react";
import { format, parseISO } from "date-fns";
import { es } from "date-fns/locale";
import { AlertTriangle, CalendarOff, Plus } from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { fetchClosedDates } from "@/hooks/useClosedDates";
import { addClosedDates, CLOSED_DATES_KEY, ClosedDate, findClosedDate } from "@/lib/closedDates";
import { Button } from "@/components/ui/button";
import { Calendar } from "@/components/ui/calendar";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

const LOCATION_LABELS: Record<string, string> = {
  all: "Todos los locales",
  tarragona: "Lo Zio Tarragona",
  arrabassada: "Lo Zio Arrabassada",
};

const toKey = (d: Date) => format(d, "yyyy-MM-dd");
const longDate = (date: string) => format(parseISO(date), "EEEE d 'de' MMMM yyyy", { locale: es });

interface Props {
  closedDates: ClosedDate[];
  reservations: { reservation_date: string; location: string; status: string }[];
  onChanged: () => Promise<void>;
}

const AdminClosedDates = ({ closedDates, reservations, onChanged }: Props) => {
  const [open, setOpen] = useState(false);
  const [days, setDays] = useState<Date[]>([]);
  const [location, setLocation] = useState("all");
  const [reason, setReason] = useState("");
  const [saving, setSaving] = useState(false);

  const today = toKey(new Date());
  const upcoming = closedDates.filter((c) => c.date >= today);

  const countReservations = (date: string, loc: string) =>
    reservations.filter((r) => r.reservation_date === date && r.status !== "cancelled" &&
      (loc === "all" || r.location === loc)).length;

  const selectedKeys = days.map(toKey).sort();
  const affected = selectedKeys.reduce((sum, d) => sum + countReservations(d, location), 0);

  /** Re-read before writing so another admin's changes are not overwritten. */
  const save = async (change: (current: ClosedDate[]) => ClosedDate[], message: string) => {
    setSaving(true);
    try {
      const current = (await fetchClosedDates()).filter((c) => c.date >= today);
      const { error } = await supabase.from("site_settings").upsert({
        key: CLOSED_DATES_KEY,
        value: change(current).map((c) => ({ ...c })),
        updated_at: new Date().toISOString(),
      });
      if (error) throw error;
      await onChanged();
      toast.success(message);
      return true;
    } catch (error) {
      console.error(error);
      toast.error("No se han podido guardar los días cerrados. Inténtalo de nuevo.");
      return false;
    } finally {
      setSaving(false);
    }
  };

  const openDialog = () => {
    setDays([]);
    setLocation("all");
    setReason("");
    setOpen(true);
  };

  const handleClose = async () => {
    const ok = await save(
      (current) => addClosedDates(current, selectedKeys, location, reason.trim()),
      selectedKeys.length === 1 ? "Día cerrado a reservas online" : "Días cerrados a reservas online",
    );
    if (ok) setOpen(false);
  };

  const handleReopen = (c: ClosedDate) =>
    save(
      (current) => current.filter((x) => !(x.date === c.date && x.location === c.location)),
      "Día abierto de nuevo a reservas online",
    );

  return (
    <div className="bg-card rounded-lg p-4 border border-border shadow-sm">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <p className="font-body font-bold text-foreground text-sm flex items-center gap-2">
            <CalendarOff className="w-4 h-4" /> Días cerrados
          </p>
          <p className="text-muted-foreground font-body text-xs mt-0.5">
            Festivos o vacaciones en los que no se puede reservar online. El resto de días sigue igual.
          </p>
        </div>
        <Button size="sm" variant="outline" onClick={openDialog} className="font-body font-bold shrink-0">
          <Plus className="w-4 h-4 mr-1" /> Cerrar un día
        </Button>
      </div>

      {upcoming.length === 0 ? (
        <p className="text-muted-foreground font-body text-xs mt-3 pt-3 border-t border-border">
          No hay ningún día cerrado próximamente.
        </p>
      ) : (
        <ul className="mt-3 border-t border-border divide-y divide-border">
          {upcoming.map((c) => {
            const count = countReservations(c.date, c.location);
            return (
              <li key={`${c.date}-${c.location}`} className="flex items-center justify-between gap-3 py-2.5">
                <div className="min-w-0">
                  <p className="font-body font-bold text-foreground text-sm first-letter:uppercase">{longDate(c.date)}</p>
                  <p className="font-body text-muted-foreground text-xs break-words">
                    {LOCATION_LABELS[c.location] || c.location}{c.reason && ` · ${c.reason}`}
                  </p>
                  {count > 0 && (
                    <p className="font-body text-destructive text-xs mt-0.5">
                      {count === 1 ? "Queda 1 reserva sin cancelar" : `Quedan ${count} reservas sin cancelar`} ese día
                    </p>
                  )}
                </div>
                <Button size="sm" variant="ghost" disabled={saving} onClick={() => handleReopen(c)}
                  className="font-body text-xs text-primary shrink-0">
                  Volver a abrir
                </Button>
              </li>
            );
          })}
        </ul>
      )}

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="sm:max-w-md max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle className="font-display text-xl">Cerrar días a reservas online</DialogTitle>
            <DialogDescription className="font-body">
              Toca en el calendario el día que cerráis. Puedes marcar varios.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-4">
            <div className="flex justify-center border border-border rounded-lg">
              <Calendar
                mode="multiple"
                selected={days}
                onSelect={(d) => setDays(d || [])}
                disabled={(d) => toKey(d) < today || findClosedDate(closedDates, location, toKey(d)) !== undefined}
                locale={es}
              />
            </div>

            <div>
              <Label htmlFor="closed-location" className="font-body font-bold">Local</Label>
              <select id="closed-location" value={location}
                onChange={(e) => { setLocation(e.target.value); setDays([]); }}
                className="mt-1.5 w-full px-3 py-2.5 rounded-lg bg-background border border-input font-body text-foreground text-sm focus:outline-none focus:ring-2 focus:ring-primary">
                {Object.entries(LOCATION_LABELS).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
              </select>
            </div>

            <div>
              <Label htmlFor="closed-reason" className="font-body font-bold">
                Motivo <span className="text-muted-foreground font-normal">(opcional, lo verán los clientes)</span>
              </Label>
              <Input id="closed-reason" value={reason} maxLength={60} onChange={(e) => setReason(e.target.value)}
                placeholder="Ej.: Fin de año" className="mt-1.5 font-body" />
            </div>

            {affected > 0 && (
              <div className="flex gap-2 rounded-lg border border-destructive/40 bg-destructive/10 p-3 font-body text-sm text-foreground">
                <AlertTriangle className="w-4 h-4 mt-0.5 shrink-0 text-destructive" />
                <p>
                  Ya hay {affected} {affected === 1 ? "reserva" : "reservas"} en {selectedKeys.length === 1 ? "ese día" : "esos días"}.
                  {" "}No se cancelan solas: avisa a los clientes y cancélalas desde la lista.
                </p>
              </div>
            )}

            <p className="font-body text-xs text-muted-foreground">
              No afecta a los pedidos a domicilio o para recoger, ni a las reservas manuales que crees desde el panel.
            </p>

            <Button onClick={handleClose} disabled={saving || days.length === 0} className="w-full font-body font-bold">
              {saving ? "Guardando..."
                : days.length === 0 ? "Elige al menos un día"
                : days.length === 1 ? `Cerrar el ${format(days[0], "d 'de' MMMM", { locale: es })}`
                : `Cerrar ${days.length} días`}
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
};

export default AdminClosedDates;

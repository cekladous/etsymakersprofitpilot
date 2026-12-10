import React, { useState } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { base44 } from "@/api/base44Client";
import { useAuth } from "@/components/auth/AuthProvider";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from "@/components/ui/dialog";
import { Plus, Trash2, Loader2 } from "lucide-react";

const LASER_TYPES = [
  { value: "co2", label: "CO2" },
  { value: "diode", label: "Diode" },
  { value: "fiber", label: "Fiber" },
];

const MACHINE_TYPES = [
  { value: "laser", label: "Laser" },
  { value: "vinyl_cutter", label: "Cutting machine" },
  { value: "printer", label: "Printer" },
  { value: "other", label: "Other" },
];

const KINDS = [
  { value: "laser", label: "Laser" },
  { value: "cutter", label: "Cutting machine" },
  { value: "other", label: "Other" },
];

const today = () => new Date().toISOString().slice(0, 10);
const slug = (v) => String(v || "").trim().toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

const emptyDraft = {
  brandLabel: "",
  model: "",
  kind: "laser",
  laser_type: "",
  machine_type: "laser",
};

/**
 * Admin editor for the shared machine list. Every screen reads this list, so a
 * machine added here reaches the machine form and the material settings dialog
 * at once, with the date it was last checked.
 */
export default function MachineCatalogAdmin() {
  const { user } = useAuth();
  const isAdmin = user?.role === "admin";
  const queryClient = useQueryClient();
  const [addOpen, setAddOpen] = useState(false);
  const [draft, setDraft] = useState(emptyDraft);

  const { data: rows = [], isLoading } = useQuery({
    queryKey: ["machine-catalog"],
    queryFn: () => base44.entities.MachineCatalogEntry.filter({}, "brand", 500),
  });

  const invalidate = () => queryClient.invalidateQueries({ queryKey: ["machine-catalog"] });

  const addMutation = useMutation({
    mutationFn: (entry) => base44.entities.MachineCatalogEntry.create(entry),
    onSuccess: () => {
      invalidate();
      setAddOpen(false);
      setDraft(emptyDraft);
    },
  });

  const setTypeMutation = useMutation({
    mutationFn: ({ id, laser_type }) =>
      base44.entities.MachineCatalogEntry.update(id, { laser_type: laser_type || null, reviewed_on: today() }),
    onSuccess: invalidate,
  });

  const deleteMutation = useMutation({
    mutationFn: (id) => base44.entities.MachineCatalogEntry.delete(id),
    onSuccess: invalidate,
  });

  const brands = [];
  const byBrand = new Map();
  for (const row of rows) {
    let group = byBrand.get(row.brand);
    if (!group) {
      group = { brand: row.brand, label: row.label, kind: row.kind, models: [] };
      byBrand.set(row.brand, group);
      brands.push(group);
    }
    group.models.push(row);
  }

  const reviewedOn = rows.find((r) => r.reviewed_on)?.reviewed_on || "";

  const handleAdd = () => {
    const label = draft.brandLabel.trim();
    const model = draft.model.trim();
    if (!label || !model) return;
    const existing = rows.find((r) => r.brand === slug(label) || r.label.toLowerCase() === label.toLowerCase());
    addMutation.mutate({
      brand: existing ? existing.brand : slug(label),
      label: existing ? existing.label : label,
      model,
      kind: draft.kind,
      // "Other" is the seller's own machine, so its type is never filled in here.
      laser_type: model.toLowerCase() === "other" || draft.kind !== "laser" ? null : draft.laser_type || null,
      machine_type: draft.machine_type,
      reviewed_on: today(),
      active: true,
    });
  };

  return (
    <Card>
      <CardHeader>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <CardTitle className="text-lg">Machine list</CardTitle>
            <CardDescription>
              The brands and models offered everywhere machines are picked, and the laser type each
              one has. {rows.length} models across {brands.length} brands.
              {reviewedOn ? ` Last checked ${reviewedOn}.` : ""}
            </CardDescription>
          </div>
          {isAdmin && (
            <Button onClick={() => setAddOpen(true)} className="bg-emerald-600 hover:bg-emerald-700">
              <Plus className="w-4 h-4 mr-2" />
              Add model
            </Button>
          )}
        </div>
      </CardHeader>

      <CardContent className="space-y-4">
        {!isAdmin && (
          <p className="rounded-lg bg-stone-50 p-3 text-sm text-stone-700">
            Only an admin can change the machine list. You can read it here.
          </p>
        )}

        {isLoading ? (
          <div className="py-10 text-center text-sm text-stone-600">Loading the machine list...</div>
        ) : (
          <div className="space-y-4">
            {brands.map((group) => (
              <div key={group.brand} className="rounded-lg border border-stone-200 p-3">
                <div className="mb-2 flex items-center gap-2">
                  <span className="text-sm font-semibold text-stone-900">{group.label}</span>
                  <Badge variant="outline" className="text-[10px]">
                    {KINDS.find((k) => k.value === group.kind)?.label || group.kind}
                  </Badge>
                </div>
                <div className="grid gap-2 sm:grid-cols-2">
                  {group.models.map((row) => (
                    <div
                      key={row.id}
                      className="flex items-center gap-2 rounded-md bg-stone-50 px-2 py-1.5"
                    >
                      <span className="flex-1 truncate text-sm text-stone-800">{row.model}</span>
                      {row.kind === "laser" ? (
                        isAdmin ? (
                          <Select
                            value={row.laser_type || "none"}
                            onValueChange={(v) =>
                              setTypeMutation.mutate({ id: row.id, laser_type: v === "none" ? "" : v })
                            }
                          >
                            <SelectTrigger className="h-7 w-28 text-xs">
                              <SelectValue />
                            </SelectTrigger>
                            <SelectContent>
                              <SelectItem value="none">Not set</SelectItem>
                              {LASER_TYPES.map((t) => (
                                <SelectItem key={t.value} value={t.value}>
                                  {t.label}
                                </SelectItem>
                              ))}
                            </SelectContent>
                          </Select>
                        ) : (
                          <span className="text-xs text-stone-600">
                            {LASER_TYPES.find((t) => t.value === row.laser_type)?.label || "Not set"}
                          </span>
                        )
                      ) : (
                        <span className="text-xs text-stone-600">
                          {MACHINE_TYPES.find((t) => t.value === row.machine_type)?.label || ""}
                        </span>
                      )}
                      {isAdmin && (
                        <button
                          type="button"
                          aria-label={`Remove ${row.model}`}
                          onClick={() => deleteMutation.mutate(row.id)}
                          className="rounded p-1 text-stone-500 hover:bg-stone-200 hover:text-red-700"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            ))}
          </div>
        )}
      </CardContent>

      <Dialog open={addOpen} onOpenChange={setAddOpen}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Add a machine model</DialogTitle>
          </DialogHeader>
          <div className="space-y-3">
            <div className="space-y-1.5">
              <Label>Brand</Label>
              <Input
                value={draft.brandLabel}
                onChange={(e) => setDraft({ ...draft, brandLabel: e.target.value })}
                placeholder="xTool"
              />
              <p className="text-xs text-stone-600">An existing brand is matched by name.</p>
            </div>
            <div className="space-y-1.5">
              <Label>Model</Label>
              <Input
                value={draft.model}
                onChange={(e) => setDraft({ ...draft, model: e.target.value })}
                placeholder="S1"
              />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label>Machine kind</Label>
                <Select
                  value={draft.kind}
                  onValueChange={(v) =>
                    setDraft({
                      ...draft,
                      kind: v,
                      machine_type: v === "cutter" ? "vinyl_cutter" : v === "laser" ? "laser" : draft.machine_type,
                    })
                  }
                >
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {KINDS.map((k) => (
                      <SelectItem key={k.value} value={k.value}>
                        {k.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1.5">
                <Label>Laser type</Label>
                <Select
                  value={draft.laser_type || "none"}
                  onValueChange={(v) => setDraft({ ...draft, laser_type: v === "none" ? "" : v })}
                  disabled={draft.kind !== "laser"}
                >
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="none">Not set</SelectItem>
                    {LASER_TYPES.map((t) => (
                      <SelectItem key={t.value} value={t.value}>
                        {t.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>
            <p className="text-xs text-stone-600">
              Leave the laser type unset when the model does not determine one, as with an "Other"
              entry. The seller is never shown a guessed type.
            </p>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setAddOpen(false)}>
              Cancel
            </Button>
            <Button
              onClick={handleAdd}
              disabled={addMutation.isPending || !draft.brandLabel.trim() || !draft.model.trim()}
              className="bg-emerald-600 hover:bg-emerald-700"
            >
              {addMutation.isPending && <Loader2 className="w-4 h-4 mr-2 animate-spin" />}
              Add model
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Card>
  );
}
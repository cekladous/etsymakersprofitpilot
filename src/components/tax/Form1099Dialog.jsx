import React, { useEffect, useState } from "react";
import { base44 } from "@/api/base44Client";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Loader2, Trash2 } from "lucide-react";

const PROCESSORS = [
  { value: "etsy", label: "Etsy" },
  { value: "square", label: "Square" },
  { value: "paypal", label: "PayPal" },
  { value: "other", label: "Other" },
];

export default function Form1099Dialog({ open, onOpenChange, record, defaultYear, onSaved }) {
  const [form, setForm] = useState({});
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!open) return;
    setError("");
    setForm(
      record
        ? {
            tax_year: record.tax_year ?? "",
            processor: record.processor || "etsy",
            processor_label: record.processor_label || "",
            gross_proceeds: record.gross_proceeds ?? "",
            form_reference: record.form_reference || "",
            received: !!record.received,
            notes: record.notes || "",
          }
        : {
            tax_year: defaultYear || new Date().getFullYear(),
            processor: "etsy",
            processor_label: "",
            gross_proceeds: "",
            form_reference: "",
            received: false,
            notes: "",
          }
    );
  }, [open, record, defaultYear]);

  const set = (field, value) => setForm((prev) => ({ ...prev, [field]: value }));

  const handleSave = async () => {
    if (!form.tax_year) {
      setError("Enter the year printed on the form.");
      return;
    }
    setSaving(true);
    setError("");
    try {
      const payload = {
        tax_year: Number(form.tax_year),
        processor: form.processor,
        processor_label: form.processor_label.trim(),
        gross_proceeds: Number(form.gross_proceeds) || 0,
        form_reference: form.form_reference.trim(),
        received: !!form.received,
        notes: form.notes.trim(),
      };
      if (record) {
        await base44.entities.Tax1099K.update(record.id, payload);
      } else {
        const me = await base44.auth.me();
        await base44.entities.Tax1099K.create({ ...payload, owner_user_id: me.id });
      }
      onSaved?.();
      onOpenChange(false);
    } catch (err) {
      setError(`Could not save: ${err.message}`);
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async () => {
    if (!record) return;
    setSaving(true);
    try {
      await base44.entities.Tax1099K.delete(record.id);
      onSaved?.();
      onOpenChange(false);
    } catch (err) {
      setError(`Could not delete: ${err.message}`);
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>{record ? "Edit 1099-K" : "Add a 1099-K"}</DialogTitle>
          <DialogDescription>
            Each processor files its own form, so they are entered one at a time. Copy Box 1a
            exactly as printed. The app never calculates this figure.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-3">
          <div className="grid grid-cols-2 gap-3">
            <div>
              <Label>Year</Label>
              <Input
                type="number"
                value={form.tax_year}
                onChange={(e) => set("tax_year", e.target.value)}
              />
            </div>
            <div>
              <Label>Processor</Label>
              <Select value={form.processor} onValueChange={(v) => set("processor", v)}>
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {PROCESSORS.map((option) => (
                    <SelectItem key={option.value} value={option.value}>
                      {option.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>

          {form.processor === "other" && (
            <div>
              <Label>Processor name</Label>
              <Input
                value={form.processor_label}
                onChange={(e) => set("processor_label", e.target.value)}
                placeholder="Shopify Payments"
              />
            </div>
          )}

          <div className="grid grid-cols-2 gap-3">
            <div>
              <Label>Gross proceeds (Box 1a)</Label>
              <Input
                type="number"
                step="0.01"
                value={form.gross_proceeds}
                onChange={(e) => set("gross_proceeds", e.target.value)}
              />
            </div>
            <div>
              <Label>Form reference</Label>
              <Input
                value={form.form_reference}
                onChange={(e) => set("form_reference", e.target.value)}
                placeholder="Account or form number"
              />
            </div>
          </div>

          <label className="flex items-center gap-2 text-sm text-stone-700">
            <input
              type="checkbox"
              checked={!!form.received}
              onChange={(e) => set("received", e.target.checked)}
            />
            I have the form in hand
          </label>

          <div>
            <Label>Notes</Label>
            <Textarea rows={2} value={form.notes} onChange={(e) => set("notes", e.target.value)} />
          </div>

          {error && <p className="rounded-lg bg-red-50 p-2 text-xs text-red-800">{error}</p>}
        </div>

        <DialogFooter className="gap-2">
          {record && (
            <Button variant="ghost" onClick={handleDelete} disabled={saving} className="text-red-700">
              <Trash2 className="w-4 h-4 mr-2" /> Delete
            </Button>
          )}
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button onClick={handleSave} disabled={saving} className="bg-emerald-600 hover:bg-emerald-700">
            {saving && <Loader2 className="w-4 h-4 mr-2 animate-spin" />}
            Save
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
import React, { useEffect, useState } from "react";
import { base44 } from "@/api/base44Client";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle, DialogDescription } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Loader2, Trash2 } from "lucide-react";

const EMPTY = {
  period_month: "",
  jurisdiction: "",
  channel: "direct",
  collected: "",
  remitted: "",
  remitted_date: "",
  reference: "",
  notes: "",
};

export default function RemittanceDialog({ open, onOpenChange, record, defaultMonth, onSaved }) {
  const [form, setForm] = useState(EMPTY);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!open) return;
    setError("");
    setForm(
      record
        ? {
            period_month: record.period_month || "",
            jurisdiction: record.jurisdiction || "",
            channel: record.channel || "direct",
            collected: record.collected ?? "",
            remitted: record.remitted ?? "",
            remitted_date: record.remitted_date || "",
            reference: record.reference || "",
            notes: record.notes || "",
          }
        : { ...EMPTY, period_month: defaultMonth || "" }
    );
  }, [open, record, defaultMonth]);

  const set = (field, value) => setForm((prev) => ({ ...prev, [field]: value }));

  const handleSave = async () => {
    if (!/^\d{4}-\d{2}$/.test(form.period_month)) {
      setError("Choose the month this tax belongs to.");
      return;
    }
    setSaving(true);
    setError("");
    try {
      const payload = {
        period_month: form.period_month,
        jurisdiction: form.jurisdiction.trim(),
        channel: form.channel,
        collected: Number(form.collected) || 0,
        remitted: Number(form.remitted) || 0,
        remitted_date: form.remitted_date || "",
        reference: form.reference.trim(),
        notes: form.notes.trim(),
      };
      if (record) {
        await base44.entities.SalesTaxRemittance.update(record.id, payload);
      } else {
        const me = await base44.auth.me();
        await base44.entities.SalesTaxRemittance.create({ ...payload, owner_user_id: me.id });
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
      await base44.entities.SalesTaxRemittance.delete(record.id);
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
          <DialogTitle>{record ? "Edit tax remittance" : "Record a tax remittance"}</DialogTitle>
          <DialogDescription>
            Tax collected is never income. Recording what was paid to the authority is what lets
            tax in and tax out be shown to balance.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-3">
          <div className="grid grid-cols-2 gap-3">
            <div>
              <Label>Month</Label>
              <Input
                type="month"
                value={form.period_month}
                onChange={(e) => set("period_month", e.target.value)}
              />
            </div>
            <div>
              <Label>Jurisdiction</Label>
              <Input
                placeholder="CO"
                value={form.jurisdiction}
                onChange={(e) => set("jurisdiction", e.target.value)}
              />
            </div>
          </div>

          <div>
            <Label>Collected by</Label>
            <Select value={form.channel} onValueChange={(v) => set("channel", v)}>
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="direct">Me (direct sales)</SelectItem>
                <SelectItem value="etsy">Etsy</SelectItem>
                <SelectItem value="other">Other</SelectItem>
              </SelectContent>
            </Select>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <Label>Tax collected</Label>
              <Input
                type="number"
                step="0.01"
                value={form.collected}
                onChange={(e) => set("collected", e.target.value)}
              />
            </div>
            <div>
              <Label>Tax remitted</Label>
              <Input
                type="number"
                step="0.01"
                value={form.remitted}
                onChange={(e) => set("remitted", e.target.value)}
              />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <Label>Paid on</Label>
              <Input
                type="date"
                value={form.remitted_date}
                onChange={(e) => set("remitted_date", e.target.value)}
              />
            </div>
            <div>
              <Label>Reference</Label>
              <Input
                placeholder="Filing number"
                value={form.reference}
                onChange={(e) => set("reference", e.target.value)}
              />
            </div>
          </div>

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
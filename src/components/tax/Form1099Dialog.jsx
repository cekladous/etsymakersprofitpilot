import React, { useEffect, useRef, useState } from "react";
import { base44 } from "@/api/base44Client";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Loader2, Trash2, Upload, FileText, Eye, AlertTriangle, CheckCircle2 } from "lucide-react";

const PROCESSORS = [
  { value: "etsy", label: "Etsy" },
  { value: "square", label: "Square" },
  { value: "paypal", label: "PayPal" },
  { value: "other", label: "Other" },
];

const PROCESSOR_LABEL = { etsy: "Etsy", square: "Square", paypal: "PayPal", other: "Other" };

const money = (value) =>
  new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(Number(value) || 0);

/** Map the payer name printed on a form onto the processor list. Never forces a match. */
const guessProcessor = (payerName) => {
  const name = String(payerName || "").toLowerCase();
  if (!name) return null;
  if (name.includes("etsy")) return "etsy";
  if (name.includes("square")) return "square";
  if (name.includes("paypal")) return "paypal";
  return "other";
};

export default function Form1099Dialog({
  open,
  onOpenChange,
  record,
  defaultYear,
  existingForms = [],
  onSaved,
}) {
  const [form, setForm] = useState({});
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [reading, setReading] = useState(false);
  const [read, setRead] = useState(null);
  const [fileError, setFileError] = useState("");
  const fileInputRef = useRef(null);

  useEffect(() => {
    if (!open) return;
    setError("");
    setFileError("");
    setRead(null);
    setReading(false);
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
            form_file_uri: record.form_file_uri || "",
            form_file_name: record.form_file_name || "",
            gross_proceeds_source: record.gross_proceeds_source || "manual",
          }
        : {
            tax_year: defaultYear || new Date().getFullYear(),
            processor: "etsy",
            processor_label: "",
            gross_proceeds: "",
            form_reference: "",
            received: false,
            notes: "",
            form_file_uri: "",
            form_file_name: "",
            gross_proceeds_source: "manual",
          }
    );
  }, [open, record, defaultYear]);

  const set = (field, value) => setForm((prev) => ({ ...prev, [field]: value }));

  /**
   * Upload, then read. The file is kept whatever happens, because the form itself is worth
   * having on the year. Nothing read from it is saved until the seller presses Save, and a
   * figure she has already typed is never overwritten by a guess.
   */
  const handleFile = async (event) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;

    setFileError("");
    setRead(null);
    setReading(true);
    setError("");

    try {
      const { file_uri } = await base44.integrations.Core.UploadPrivateFile({ file });
      set("form_file_uri", file_uri);
      set("form_file_name", file.name);

      const response = await base44.functions.invoke("extract1099K", { file_uri });
      const data = response?.data || {};

      if (data.status !== "success") {
        setFileError(
          "The form is attached, but its figures could not be read. Enter Box 1a by hand and check the other fields against the PDF."
        );
        return;
      }

      const fields = data.fields || {};
      const gross = fields.gross_proceeds;
      const hasGross = gross !== null && gross !== undefined && gross !== "" && !isNaN(Number(gross));
      const year = fields.tax_year ? Number(fields.tax_year) : null;
      const processor = guessProcessor(fields.payer_name);

      setRead({
        year,
        processor,
        payer: fields.payer_name || "",
        gross: hasGross ? Number(gross) : null,
      });

      setForm((prev) => ({
        ...prev,
        // An existing record keeps the year and processor it was filed under; only the
        // figure is offered, and only into an empty field.
        tax_year: record ? prev.tax_year : year || prev.tax_year,
        processor: record ? prev.processor : processor || prev.processor,
        processor_label: prev.processor_label || (processor === "other" ? fields.payer_name || "" : ""),
        gross_proceeds:
          prev.gross_proceeds === "" || prev.gross_proceeds === undefined || prev.gross_proceeds === null
            ? hasGross
              ? Number(gross)
              : ""
            : prev.gross_proceeds,
      }));
    } catch (err) {
      setFileError(`Could not read the file: ${err.message}`);
    } finally {
      setReading(false);
    }
  };

  const viewForm = async () => {
    if (!form.form_file_uri) return;
    try {
      const { signed_url } = await base44.integrations.Core.CreateFileSignedUrl({
        file_uri: form.form_file_uri,
      });
      window.open(signed_url, "_blank", "noopener,noreferrer");
    } catch (err) {
      setFileError(`Could not open the form: ${err.message}`);
    }
  };

  const removeFile = () => {
    set("form_file_uri", "");
    set("form_file_name", "");
    setRead(null);
    setFileError("");
  };

  const handleSave = async () => {
    if (!form.tax_year) {
      setError("Enter the year printed on the form.");
      return;
    }
    if (
      form.gross_proceeds === "" ||
      form.gross_proceeds === null ||
      form.gross_proceeds === undefined ||
      isNaN(Number(form.gross_proceeds))
    ) {
      setError("Enter the gross proceeds figure from Box 1a, exactly as printed.");
      return;
    }

    const clash = existingForms.find(
      (existing) =>
        Number(existing.tax_year) === Number(form.tax_year) &&
        existing.processor === form.processor &&
        existing.id !== record?.id
    );
    if (clash) {
      setError(
        `A ${PROCESSOR_LABEL[form.processor] || form.processor} 1099-K for ${form.tax_year} is already on file. Close this and edit that one instead.`
      );
      return;
    }

    setSaving(true);
    setError("");
    try {
      const readMatchesTyped =
        read && read.gross !== null && Number(form.gross_proceeds) === Number(read.gross);
      const payload = {
        tax_year: Number(form.tax_year),
        processor: form.processor,
        processor_label: form.processor_label.trim(),
        gross_proceeds: Number(form.gross_proceeds),
        gross_proceeds_source: readMatchesTyped ? "extracted" : "manual",
        form_reference: form.form_reference.trim(),
        received: !!form.received,
        notes: form.notes.trim(),
        form_file_uri: form.form_file_uri || "",
        form_file_name: form.form_file_name || "",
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
      <DialogContent className="max-w-lg max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{record ? "Edit 1099-K" : "Add a 1099-K"}</DialogTitle>
          <DialogDescription>
            Each processor files its own form, so they are entered one at a time. Upload the PDF
            and check the figures, or type Box 1a exactly as printed. The app never calculates this
            figure.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-3">
          <div className="rounded-lg border border-stone-200 bg-stone-50 p-3">
            <div className="flex flex-wrap items-center gap-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => fileInputRef.current?.click()}
                disabled={reading}
              >
                {reading ? (
                  <Loader2 className="w-4 h-4 mr-2 animate-spin" />
                ) : (
                  <Upload className="w-4 h-4 mr-2" />
                )}
                {reading ? "Reading the form" : form.form_file_uri ? "Replace the PDF" : "Upload the PDF"}
              </Button>
              {form.form_file_uri && (
                <>
                  <Button type="button" variant="ghost" size="sm" onClick={viewForm}>
                    <Eye className="w-4 h-4 mr-2" /> View form
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    className="text-red-700"
                    onClick={removeFile}
                  >
                    Remove
                  </Button>
                </>
              )}
            </div>
            {form.form_file_name && (
              <p className="mt-2 flex items-center gap-1.5 text-xs text-stone-600">
                <FileText className="w-3.5 h-3.5" /> {form.form_file_name} (stored privately)
              </p>
            )}
            {!form.form_file_uri && (
              <p className="mt-2 text-xs text-stone-500">
                Etsy does not provide these through its API. Download each year from Shop Manager,
                then Finances, then Legal and tax information, and upload it here.
              </p>
            )}
          </div>

          <input
            ref={fileInputRef}
            type="file"
            accept=".pdf,application/pdf,image/png,image/jpeg"
            className="hidden"
            onChange={handleFile}
          />

          {read && (
            <div className="rounded-lg border border-amber-200 bg-amber-50 p-3">
              <p className="flex items-center gap-1.5 text-xs font-semibold text-amber-900">
                <FileText className="w-3.5 h-3.5" /> Read from the form. Check it against the PDF
                before saving.
              </p>
              <ul className="mt-1.5 space-y-0.5 text-xs text-amber-900">
                <li>Year: {read.year || "could not be read"}</li>
                <li>Payer: {read.payer || "could not be read"}</li>
                <li>
                  Gross proceeds (Box 1a):{" "}
                  {read.gross === null ? (
                    <span className="font-semibold">could not be read, enter it by hand</span>
                  ) : (
                    money(read.gross)
                  )}
                </li>
              </ul>
              <p className="mt-1.5 text-[11px] leading-relaxed text-amber-800">
                Nothing is saved until you press Save. A figure you had already typed was left
                alone, and anything read here is only a suggestion.
              </p>
            </div>
          )}

          {fileError && (
            <p className="flex items-start gap-1.5 rounded-lg bg-amber-50 p-2 text-xs text-amber-900">
              <AlertTriangle className="w-3.5 h-3.5 mt-0.5 shrink-0" /> {fileError}
            </p>
          )}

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
            {saving ? <Loader2 className="w-4 h-4 mr-2 animate-spin" /> : <CheckCircle2 className="w-4 h-4 mr-2" />}
            Save
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
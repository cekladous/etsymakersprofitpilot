import React, { useRef, useState } from "react";
import { base44 } from "@/api/base44Client";
import { useAuth } from "@/components/auth/AuthProvider";
import useMachineCatalog from "@/hooks/useMachineCatalog";
import { parseDelimited, validateRows } from "@/lib/materialSettingsImport";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "@/components/ui/dialog";
import { Upload, CheckCircle2, AlertTriangle, Loader2 } from "lucide-react";

const EXAMPLE = "brand,model,material_name,thickness_mm,operation,speed_mm_s,power_min_pct,power_max_pct,passes";

/**
 * Brings a seller's laser settings in from a pasted table or an exported file.
 * Nothing is written until they have seen which rows are ready and which need
 * attention, and the rows that need attention are never guessed at.
 */
export default function MaterialSettingsImportDialog({
  open,
  onOpenChange,
  existingSettings = [],
  onImported,
}) {
  const { user } = useAuth();
  const catalog = useMachineCatalog();
  const fileRef = useRef(null);

  const [text, setText] = useState("");
  const [result, setResult] = useState(null);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);

  const reset = () => {
    setText("");
    setResult(null);
    setError("");
  };

  const handleFile = async (event) => {
    const file = event.target.files?.[0];
    if (!file) return;
    setError("");
    try {
      if (/\.(xlsx|xls)$/i.test(file.name)) {
        const xlsxModule = await import("@e965/xlsx");
        const XLSX = xlsxModule.default || xlsxModule;
        const buffer = await file.arrayBuffer();
        const workbook = XLSX.read(new Uint8Array(buffer), { type: "array" });
        const sheet = workbook.Sheets[workbook.SheetNames[0]];
        const rows = XLSX.utils.sheet_to_json(sheet, { defval: "" });
        setText("");
        setResult(validateRows(rows, catalog, existingSettings));
      } else {
        const content = await file.text();
        setText(content);
        const rows = parseDelimited(content);
        setResult(rows.length ? validateRows(rows, catalog, existingSettings) : null);
        if (!rows.length) setError("That file has no data rows.");
      }
    } catch (err) {
      setError(`Could not read that file: ${err.message}`);
    }
    event.target.value = "";
  };

  const handleCheck = () => {
    setError("");
    const rows = parseDelimited(text);
    if (!rows.length) {
      setError("Paste a header row and at least one setting.");
      setResult(null);
      return;
    }
    setResult(validateRows(rows, catalog, existingSettings));
  };

  const handleImport = async () => {
    if (!result?.ready?.length || !user) return;
    setSaving(true);
    setError("");
    try {
      await base44.entities.LaserSetting.bulkCreate(
        result.ready.map((row) => ({ ...row, owner_user_id: user.id }))
      );
      onImported?.();
      reset();
      onOpenChange(false);
    } catch (err) {
      setError(`Import failed: ${err.message}`);
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) reset();
        onOpenChange(next);
      }}
    >
      <DialogContent className="max-w-2xl max-h-[85vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Import material settings</DialogTitle>
          <DialogDescription>
            Paste a table from your laser software or choose an exported CSV or Excel file. Columns are
            matched by name, and the laser type comes from the machine rather than the file.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-3">
          <Textarea
            value={text}
            onChange={(e) => {
              setText(e.target.value);
              setResult(null);
            }}
            rows={6}
            placeholder={EXAMPLE}
            className="font-mono text-xs"
          />

          <div className="flex flex-wrap items-center gap-2">
            <input
              ref={fileRef}
              type="file"
              accept=".csv,.txt,.xlsx,.xls"
              onChange={handleFile}
              className="hidden"
            />
            <Button variant="outline" onClick={() => fileRef.current?.click()}>
              <Upload className="w-4 h-4 mr-2" />
              Choose a file
            </Button>
            <Button variant="outline" onClick={handleCheck} disabled={!text.trim()}>
              Check rows
            </Button>
            <span className="text-xs text-stone-600">
              Thickness in mm, speed in mm/s, power as a percentage.
            </span>
          </div>

          {error && (
            <p className="rounded-lg bg-red-50 p-3 text-sm text-red-800">{error}</p>
          )}

          {result && (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center gap-3 rounded-lg bg-stone-50 p-3 text-sm">
                <span className="inline-flex items-center gap-1.5 text-emerald-800">
                  <CheckCircle2 className="h-4 w-4" />
                  {result.ready.length} ready
                </span>
                <span className="inline-flex items-center gap-1.5 text-amber-800">
                  <AlertTriangle className="h-4 w-4" />
                  {result.problems.length} need attention
                </span>
                {result.duplicates > 0 && (
                  <span className="text-stone-700">{result.duplicates} already exist</span>
                )}
              </div>

              {result.ready.length > 0 && (
                <div className="max-h-48 overflow-y-auto rounded-lg border border-stone-200">
                  <table className="w-full text-xs">
                    <thead className="sticky top-0 bg-stone-50 text-left text-stone-700">
                      <tr>
                        <th className="px-2 py-1.5 font-medium">Machine</th>
                        <th className="px-2 py-1.5 font-medium">Material</th>
                        <th className="px-2 py-1.5 font-medium">Op</th>
                        <th className="px-2 py-1.5 font-medium">Speed</th>
                        <th className="px-2 py-1.5 font-medium">Power</th>
                        <th className="px-2 py-1.5 font-medium">Laser</th>
                      </tr>
                    </thead>
                    <tbody>
                      {result.ready.map((row, index) => (
                        <tr key={`${row.brand}-${row.model}-${row.material_name}-${index}`} className="border-t border-stone-100">
                          <td className="px-2 py-1.5 text-stone-800">
                            {row.model}
                          </td>
                          <td className="px-2 py-1.5 text-stone-800">
                            {row.material_name}
                            {row.thickness_mm != null ? ` · ${row.thickness_mm}mm` : ""}
                          </td>
                          <td className="px-2 py-1.5 text-stone-700">{row.operation}</td>
                          <td className="px-2 py-1.5 text-stone-700">{row.speed_mm_s}</td>
                          <td className="px-2 py-1.5 text-stone-700">
                            {row.power_min_pct ?? "–"}–{row.power_max_pct ?? "–"}%
                          </td>
                          <td className="px-2 py-1.5 text-stone-700">{row.laser_type}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}

              {result.problems.length > 0 && (
                <div className="max-h-48 overflow-y-auto rounded-lg border border-amber-200 bg-amber-50 p-2">
                  <p className="px-1 pb-1 text-xs font-medium text-amber-900">
                    These rows were not read. Nothing was guessed for them.
                  </p>
                  <ul className="space-y-1">
                    {result.problems.map((problem, index) => (
                      <li key={`${problem.line}-${index}`} className="text-xs text-amber-900">
                        <span className="font-medium">Line {problem.line}:</span> {problem.reason}
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          )}
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button
            onClick={handleImport}
            disabled={saving || !result?.ready?.length}
            className="bg-emerald-600 hover:bg-emerald-700"
          >
            {saving && <Loader2 className="w-4 h-4 mr-2 animate-spin" />}
            Import {result?.ready?.length || 0} settings
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
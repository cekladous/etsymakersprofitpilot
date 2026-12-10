import React, { useState } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Download, Loader2 } from "lucide-react";
import { useToast } from "@/components/ui/use-toast";
import { useFeatureAccess } from "@/components/shared/useFeatureAccess";
import { EXPORT_PRESETS, resolveRange, downloadAccountantReport, downloadAccountantWorkbook } from "./accountantExport";

const today = new Date();
const firstOfMonth = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, "0")}-01`;
const todayValue = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, "0")}-${String(today.getDate()).padStart(2, "0")}`;
const currentYear = today.getFullYear();
const yearOptions = Array.from({ length: currentYear - 2018 }, (_, i) => String(currentYear - i));

export default function AccountantExportCard() {
  const { toast } = useToast();
  const { reportCsvExport } = useFeatureAccess();
  const [preset, setPreset] = useState("this_month");
  const [customStart, setCustomStart] = useState(firstOfMonth);
  const [customEnd, setCustomEnd] = useState(todayValue);
  const [fileFormat, setFileFormat] = useState("xlsx");
  const [downloading, setDownloading] = useState(false);
  const [fromYear, setFromYear] = useState(String(currentYear - 4));
  const [toYear, setToYear] = useState(String(currentYear));
  const [building, setBuilding] = useState(false);

  const handleDownload = async () => {
    const range = resolveRange(preset, customStart, customEnd);
    if (range.error) {
      toast({ title: "Check the dates", description: range.error, variant: "destructive" });
      return;
    }
    setDownloading(true);
    try {
      await downloadAccountantReport({ ...range, fileFormat });
      toast({ title: "Report downloaded", description: `${range.label} is ready to send.` });
    } catch (error) {
      toast({
        title: "Download failed",
        description: error.message || "Please try again.",
        variant: "destructive",
      });
    } finally {
      setDownloading(false);
    }
  };

  const handleWorkbook = async () => {
    if (Number(fromYear) > Number(toYear)) {
      toast({ title: "Check the years", description: "The first year must be before the last year.", variant: "destructive" });
      return;
    }
    setBuilding(true);
    try {
      await downloadAccountantWorkbook({ startYear: Number(fromYear), endYear: Number(toYear) });
      toast({ title: "Workbook downloaded", description: `${fromYear} to ${toYear} is ready to send.` });
    } catch (error) {
      toast({
        title: "Download failed",
        description: error.message || "Please try again.",
        variant: "destructive",
      });
    } finally {
      setBuilding(false);
    }
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">Accountant Export</CardTitle>
        <p className="text-sm text-stone-500">
          Download your revenue, fee and expense totals for any period as a file you can send to your accountant.
        </p>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className={`grid grid-cols-1 sm:grid-cols-2 gap-3 ${preset === "custom" ? "lg:grid-cols-4" : "lg:grid-cols-3"}`}>
          <div className="space-y-1.5">
            <Label htmlFor="export-period" className="text-xs text-stone-600">Period</Label>
            <Select value={preset} onValueChange={setPreset}>
              <SelectTrigger id="export-period" className="h-10">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {EXPORT_PRESETS.map((option) => (
                  <SelectItem key={option.id} value={option.id}>{option.label}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          {preset === "custom" && (
            <>
              <div className="space-y-1.5">
                <Label htmlFor="export-start" className="text-xs text-stone-600">From</Label>
                <Input
                  id="export-start"
                  type="date"
                  value={customStart}
                  onChange={(e) => setCustomStart(e.target.value)}
                  className="h-10"
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="export-end" className="text-xs text-stone-600">To</Label>
                <Input
                  id="export-end"
                  type="date"
                  value={customEnd}
                  onChange={(e) => setCustomEnd(e.target.value)}
                  className="h-10"
                />
              </div>
            </>
          )}

          <div className="space-y-1.5">
            <Label htmlFor="export-format" className="text-xs text-stone-600">File type</Label>
            <Select value={fileFormat} onValueChange={setFileFormat}>
              <SelectTrigger id="export-format" className="h-10">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="xlsx" disabled={!reportCsvExport}>
                  Excel spreadsheet{reportCsvExport ? "" : " (Pro)"}
                </SelectItem>
                <SelectItem value="pdf">PDF summary</SelectItem>
              </SelectContent>
            </Select>
          </div>
        </div>

        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <p className="text-xs text-stone-500">
            Excel includes summary, revenue and expense breakdowns. PDF is a one-page summary.
          </p>
          <Button onClick={handleDownload} disabled={downloading} className="bg-emerald-600 hover:bg-emerald-700 text-white">
            {downloading ? (
              <Loader2 className="w-4 h-4 mr-2 animate-spin" />
            ) : (
              <Download className="w-4 h-4 mr-2" />
            )}
            {downloading ? "Preparing file" : "Download report"}
          </Button>
        </div>

        <div className="border-t border-stone-200 dark:border-stone-700 pt-4 space-y-3">
          <div>
            <p className="text-sm font-medium text-stone-800 dark:text-stone-100">Full accountant workbook</p>
            <p className="text-xs text-stone-500 mt-0.5">
              Every year you choose, with the profit and loss by month and by year, a transaction log behind every
              figure, and a reconciliation to Etsy, Square and the 1099-K.
            </p>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label htmlFor="workbook-from" className="text-xs text-stone-600">From year</Label>
              <Select value={fromYear} onValueChange={setFromYear}>
                <SelectTrigger id="workbook-from" className="h-10">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {yearOptions.map((year) => (
                    <SelectItem key={year} value={year}>{year}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="workbook-to" className="text-xs text-stone-600">To year</Label>
              <Select value={toYear} onValueChange={setToYear}>
                <SelectTrigger id="workbook-to" className="h-10">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {yearOptions.map((year) => (
                    <SelectItem key={year} value={year}>{year}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>

          <Button
            onClick={handleWorkbook}
            disabled={building || !reportCsvExport}
            variant="outline"
            className="w-full sm:w-auto"
          >
            {building ? (
              <Loader2 className="w-4 h-4 mr-2 animate-spin" />
            ) : (
              <Download className="w-4 h-4 mr-2" />
            )}
            {building ? "Building workbook" : reportCsvExport ? "Download workbook" : "Workbook (Pro)"}
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}
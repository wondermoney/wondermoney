import { configure } from "@testing-library/dom";
import "@/lib/translationsServer";
import "./missingValues";

// A calculator's printable summary (CalculatorPrintSummary.tsx) repeats its labels and figures,
// hidden on screen. Text queries skip it, as a visitor's eyes do; its own tests opt back in.
configure({ defaultIgnore: "script, style, .print-summary, .print-summary *" });

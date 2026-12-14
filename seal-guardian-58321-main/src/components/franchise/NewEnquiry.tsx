import { useState } from "react";
import { Copy, Loader2, Save, Send } from "lucide-react";
import api, { getErrorMessage } from "@/lib/api";
import { useToast } from "@/hooks/use-toast";
import { Choice, Field } from "@/components/franchise/ApplicationForm";
import { STATES } from "@/lib/franchiseEnquiries";

/**
 * A franchise enquiry added by hand (a call, a walk-in, a referral), by the
 * ASM or head office, with the website's Become a Franchise questions. Then
 * the application form goes to that number on WhatsApp, or its link is copied.
 */

type Asm = { id: string; name: string; active: boolean };
type Then = "send" | "link" | "save";

const input = "h-12 w-full rounded-xl border border-slate-200 bg-white px-3.5 text-base text-slate-900 outline-none transition placeholder:text-slate-400 focus:border-orange-400 focus:ring-4 focus:ring-orange-100";

export function NewEnquiryForm({ base, asms, onOpen }: {
    /** "/asm-portal/franchise-enquiries" or "/franchise-enquiries/admin" */
    base: string;
    /** Head office picks the ASM; the ASM's own are theirs. */
    asms?: Asm[];
    /** The enquiry to show next: the new one, or the one this number already had. */
    onOpen: (id: string) => void;
}) {
    const { toast } = useToast();
    const [f, setF] = useState({ name: "", mobile: "", email: "", state: "", city: "", pincode: "", store_name: "", store_area: "", category: "", asm_id: "" });
    const [busy, setBusy] = useState<Then | null>(null);
    const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setF(x => ({ ...x, [k]: e.target.value }));
    const digits = f.mobile.replace(/\D/g, "");
    const okNumber = /^[6-9]\d{9}$/.test(digits);

    const go = async (then: Then) => {
        const miss = !f.name.trim() ? ["ne-name", "Enter the name"] : !okNumber ? ["ne-mobile", "Enter the 10-digit WhatsApp number"] : !f.state ? ["ne-state", "Pick the state"] : !f.city.trim() ? ["ne-city", "Enter the city"] : f.pincode && !/^[1-9]\d{5}$/.test(f.pincode) ? ["ne-pin", "The pincode must be 6 digits"] : null;
        if (miss) { toast({ title: miss[1], variant: "destructive" }); document.getElementById(miss[0])?.focus(); return; }
        setBusy(then);
        let id: string;
        try {
            id = (await api.post(base, { ...f, mobile: digits })).data.enquiry.id;
        } catch (e: any) {
            const had = e?.response?.data?.existing_id as string | undefined;
            toast({ title: had ? "Already an enquiry" : "Could not add it", description: getErrorMessage(e, "Try again"), variant: had ? undefined : "destructive" });
            setBusy(null);
            if (had) onOpen(had);
            return;
        }
        try {
            if (then === "send") {
                await api.post(`${base}/${id}/send-form`);
                toast({ title: "Form sent on WhatsApp", description: `To +91 ${digits}` });
            } else if (then === "link") {
                const link = (await api.post(`${base}/${id}/link`)).data.link as string;
                try { await navigator.clipboard.writeText(link); toast({ title: "Enquiry added, form link copied", description: "Paste it in WhatsApp to the applicant." }); }
                catch { window.prompt("Copy the form link", link); }
            } else toast({ title: "Enquiry added" });
        } catch (e) {
            toast({ title: "Enquiry added, but the form was not sent", description: getErrorMessage(e, "Try again from the enquiry"), variant: "destructive" });
        } finally { setBusy(null); }
        onOpen(id);
    };

    return (
        <div className="grid gap-5">
            <Field label="Name" need><input id="ne-name" className={input} value={f.name} onChange={set("name")} autoComplete="name" /></Field>
            <Field label="WhatsApp number" need>
                <div className="flex items-center rounded-xl border border-slate-200 bg-white focus-within:border-orange-400 focus-within:ring-4 focus-within:ring-orange-100">
                    <span className="pl-3.5 text-base font-semibold text-slate-500">+91</span>
                    <input id="ne-mobile" className="h-12 min-w-0 flex-1 rounded-xl bg-transparent px-2 text-base tabular-nums text-slate-900 outline-none" inputMode="numeric" autoComplete="tel"
                        maxLength={14} value={f.mobile} onChange={e => setF(x => ({ ...x, mobile: e.target.value.replace(/[^\d\s]/g, "") }))} />
                </div>
            </Field>
            <Field label="Email"><input id="ne-email" className={input} type="email" inputMode="email" value={f.email} onChange={set("email")} autoComplete="email" /></Field>
            <div className="grid gap-5 sm:grid-cols-2">
                <Field label="State" need>
                    <select id="ne-state" className={input} value={f.state} onChange={set("state")} aria-label="State">
                        <option value="">Pick the state</option>
                        {STATES.map(s => <option key={s} value={s}>{s}</option>)}
                    </select>
                </Field>
                <Field label="City" need><input id="ne-city" className={input} maxLength={120} value={f.city} onChange={set("city")} aria-label="City" /></Field>
            </div>
            <Field label="Pincode"><input id="ne-pin" className={input} inputMode="numeric" maxLength={6} value={f.pincode} onChange={e => setF(x => ({ ...x, pincode: e.target.value.replace(/\D/g, "") }))} /></Field>
            <Field label="Proposed store name"><input id="ne-store" className={input} value={f.store_name} onChange={set("store_name")} /></Field>
            <Field label="Store area" hint="sq ft"><input id="ne-area" className={input} inputMode="numeric" value={f.store_area} onChange={e => setF(x => ({ ...x, store_area: e.target.value.replace(/[^\d.]/g, "") }))} /></Field>
            <Field label="Category"><Choice label="Category" value={f.category} options={["4-Wheeler", "2-Wheeler"]} onChange={v => setF(x => ({ ...x, category: x.category === v ? "" : v }))} /></Field>
            {asms && (
                <Field label="ASM">
                    <select id="ne-asm" className={input} value={f.asm_id} onChange={set("asm_id")}>
                        <option value="">By state</option>
                        {asms.filter(a => a.active).map(a => <option key={a.id} value={a.id}>{a.name}</option>)}
                    </select>
                </Field>
            )}

            <div className="grid gap-2.5 pt-1">
                <button type="button" disabled={!!busy} onClick={() => go("send")}
                    className="flex h-12 w-full items-center justify-center gap-2 rounded-2xl bg-green-600 font-black text-white shadow-md shadow-green-600/20 disabled:opacity-60">
                    {busy === "send" ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}Send form on WhatsApp
                </button>
                <div className="grid grid-cols-2 gap-2.5">
                    <button type="button" disabled={!!busy} onClick={() => go("link")} className="flex h-11 items-center justify-center gap-2 rounded-2xl border border-slate-200 bg-white text-sm font-bold text-slate-700 disabled:opacity-60">
                        {busy === "link" ? <Loader2 className="h-4 w-4 animate-spin" /> : <Copy className="h-4 w-4" />}Copy form link
                    </button>
                    <button type="button" disabled={!!busy} onClick={() => go("save")} className="flex h-11 items-center justify-center gap-2 rounded-2xl border border-slate-200 bg-white text-sm font-bold text-slate-700 disabled:opacity-60">
                        {busy === "save" ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}Save only
                    </button>
                </div>
            </div>
        </div>
    );
}

import { useEffect, useState } from "react";
import { useParams } from "react-router-dom";
import { CheckCircle2, Loader2 } from "lucide-react";
import api from "@/lib/api";
import { ApplicationForm } from "@/components/franchise/ApplicationForm";
import { blankApplication } from "@/lib/franchiseEnquiries";

/**
 * The franchise application the applicant opens from the WhatsApp link
 * (/franchise-form/:token), phone first. Sent once.
 */
type Opened = { submitted: boolean; prefill: Record<string, string>; mobile: string | null; asm_name: string | null };

export default function FranchiseFormPage() {
    const { token = "" } = useParams();
    const [d, setD] = useState<Opened | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [done, setDone] = useState(false);

    useEffect(() => {
        document.title = "Franchise Application · Autoform India";
        api.get(`/public/franchise-form/${token}`).then(r => setD(r.data)).catch(e => setError(e?.response?.data?.error ?? "This link is not valid"));
    }, [token]);

    const shell = (body: React.ReactNode) => (
        <div className="min-h-[100dvh] bg-slate-50">
            <header className="border-b border-slate-200 bg-white px-4 py-3">
                <div className="mx-auto max-w-xl">
                    <p className="text-xs font-black uppercase tracking-[0.18em] text-orange-600">Autoform India</p>
                    <h1 className="text-lg font-black text-slate-900">Franchise Application</h1>
                </div>
            </header>
            <main className="mx-auto max-w-xl px-4 py-4 pb-10">{body}</main>
        </div>
    );

    if (error) return shell(<p className="rounded-2xl bg-white p-6 text-center text-sm font-semibold text-slate-600">{error}</p>);
    if (!d) return shell(<div className="flex justify-center py-20"><Loader2 className="h-7 w-7 animate-spin text-orange-500" /></div>);
    if (done || d.submitted) return shell(
        <div className="grid justify-items-center gap-3 rounded-2xl bg-white p-8 text-center">
            <CheckCircle2 className="h-12 w-12 text-emerald-500" />
            <h2 className="text-lg font-black text-slate-900">Application submitted</h2>
            {d.asm_name && <p className="text-sm text-slate-600">Your area manager, {d.asm_name}, will contact you.</p>}
        </div>
    );
    return shell(
        <ApplicationForm
            initial={{ ...blankApplication(), ...d.prefill }}
            mobile={d.mobile}
            submitLabel="Submit application"
            onSubmit={async body => { await api.post(`/public/franchise-form/${token}`, body); setDone(true); window.scrollTo(0, 0); }}
        />
    );
}

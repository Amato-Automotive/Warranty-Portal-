import { useEffect, useState } from "react";
import { useParams } from "react-router-dom";
import { CheckCircle2 } from "lucide-react";
import api from "@/lib/api";
import { ApplicationForm } from "@/components/franchise/ApplicationForm";
import { blankApplication } from "@/lib/franchiseEnquiries";
import AutoformLoadingScreen from "@/components/ui/AutoformLoadingScreen";

/**
 * The franchise application the applicant opens from the WhatsApp link
 * (/franchise-form/:token), phone first. Sent once.
 */
type Opened = { submitted: boolean; prefill: Record<string, string>; mobile: string | null; asm_name: string | null };

/** Long enough for the AUTOFORM loader's letters to finish appearing. */
const LOADER_MS = 1400;

export default function FranchiseFormPage() {
    const { token = "" } = useParams();
    const [d, setD] = useState<Opened | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [done, setDone] = useState(false);
    const [loaderDone, setLoaderDone] = useState(false);

    useEffect(() => {
        document.title = "Franchise Application · Autoform India";
        const t = setTimeout(() => setLoaderDone(true), LOADER_MS);
        api.get(`/public/franchise-form/${token}`).then(r => setD(r.data)).catch(e => setError(e?.response?.data?.error ?? "This link is not valid"));
        return () => clearTimeout(t);
    }, [token]);

    const shell = (body: React.ReactNode) => (
        <div className="min-h-[100dvh] bg-slate-50">
            <header className="border-b border-slate-200 bg-white px-4 py-3">
                <div className="mx-auto max-w-xl">
                    <img src="/autoform-logo.png" alt="Autoform" className="h-9 w-auto max-w-[150px] object-contain" />
                </div>
            </header>
            <main className="mx-auto max-w-xl px-4 py-4 pb-10">
                <h1 className="mb-3 text-center text-xl font-black text-slate-900">Franchise Application Form</h1>
                {body}
            </main>
        </div>
    );

    if (!loaderDone || (!d && !error)) return <AutoformLoadingScreen />;
    if (error || !d) return shell(<p className="rounded-2xl bg-white p-6 text-center text-sm font-semibold text-slate-600">{error}</p>);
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

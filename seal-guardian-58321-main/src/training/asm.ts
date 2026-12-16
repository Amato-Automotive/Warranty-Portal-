/* eslint-disable @typescript-eslint/no-explicit-any -- stand-ins for the API's JSON, which the screens read untyped */
import { asmAlerts, posmByStore, type PLine } from "../../../server/src/services/asmInsights";
import { DEFAULT_SETTINGS } from "../../../server/src/services/posmHistory";
import { usageFrom } from "../../../server/src/services/posmCatalog";
import { PERIOD_IDS, customPeriod, last12, periodOf, storeStat, totals, type PeriodId, type StoreCount } from "../../../server/src/services/asmWarrantyStats";
import { parseQuarter, quarterOf, shiftQuarter, summariseBudget } from "../../../server/src/services/asmExpenseBudget";
import { SELL_MORE_PROGRAM, addSets, eligibility, noSets, setsTotal, subtractSets } from "../../../server/src/services/sellMoreEarnMore";
import { PAUSED_REQUEST_TYPES, PROBLEMS, STATUS_TEXT } from "../../../server/src/services/claimFlow";
import { FIRST_NAMES, LAST_NAMES, STORE_DETAILS_ID, iso, istDay } from "./seed";
import { LIVE_POSM_CATALOG } from "./posmCatalog";
import { seedOldWarranties, oldCard, coverOf } from "./newer";
import { warrantyCard } from "./claims";

/**
 * The ASM portal in training (/training?as=asm, 9 Dec 2026): a made-up ASM
 * with eight made-up stores, one of them the practice store itself, so what
 * a trainee does as that store shows here too. Alerts, POSM limits, warranty
 * numbers, the expense budget and Buy More free sets come from the server's
 * own rules. Nothing leaves the browser: "send" and "WhatsApp" only say what
 * would happen in the live portal.
 */

const DAY = 86_400_000;

type Store = {
    id: string; name: string; code: string; city: string; contact: string; phone: string; brands: "AF" | "AC" | "AFAC";
    franchise: boolean; verified: boolean; active: boolean;
    /** Warranties a day, recent and earlier; null: the practice store's own. */
    rate: [number, number] | null; quiet?: number;
};

const STORES: Store[] = [
    { id: STORE_DETAILS_ID, name: "Practice Car Studio", code: "PRACTICE01", city: "Indore", contact: "Ravi Kumar", phone: "9800000001", brands: "AF", franchise: true, verified: true, active: true, rate: null },
    { id: "tr-asm-2", name: "Shree Auto Decor", code: "TR-SAD", city: "Indore", contact: "Mahesh Jain", phone: "9800000012", brands: "AF", franchise: true, verified: true, active: true, rate: [1.2, 1.0] },
    { id: "tr-asm-3", name: "Royal Car Accessories", code: "TR-RCA", city: "Ujjain", contact: "Imran Khan", phone: "9800000013", brands: "AFAC", franchise: true, verified: true, active: true, rate: [0.7, 0.5] },
    { id: "tr-asm-4", name: "Speed Motors Studio", code: "TR-SMS", city: "Dewas", contact: "Sandeep Yadav", phone: "9800000014", brands: "AC", franchise: true, verified: true, active: true, rate: [0.15, 0.6] },
    { id: "tr-asm-5", name: "Car Care Point", code: "TR-CCP", city: "Bhopal", contact: "Deepa Saxena", phone: "9800000015", brands: "AF", franchise: true, verified: true, active: true, rate: [0, 0.3], quiet: 41 },
    { id: "tr-asm-6", name: "New Wheels Studio", code: "TR-NWS", city: "Bhopal", contact: "Arjun Tiwari", phone: "9800000016", brands: "AF", franchise: true, verified: false, active: true, rate: [0, 0] },
    { id: "tr-asm-7", name: "Malwa Car Zone", code: "TR-MCZ", city: "Ratlam", contact: "Gaurav Agarwal", phone: "9800000017", brands: "AF", franchise: true, verified: true, active: false, rate: [0, 0.25], quiet: 120 },
    { id: "tr-asm-8", name: "Practice Distributors", code: "TR-PD", city: "Indore", contact: "Suresh Chauhan", phone: "9800000018", brands: "AFAC", franchise: false, verified: true, active: true, rate: [0, 0] },
];
const STATE = "Madhya Pradesh";
const live = (s: Store) => s.verified && s.active;

/* Cars for the made-up warranties and leads (no Maruti Suzuki names in examples). */
const CARS: [string, string][] = [["Hyundai", "Creta"], ["Hyundai", "i20"], ["Hyundai", "Venue"], ["Tata", "Nexon"], ["Tata", "Punch"], ["Mahindra", "XUV700"], ["Mahindra", "Scorpio-N"], ["Kia", "Seltos"], ["Kia", "Sonet"], ["Toyota", "Innova Crysta"], ["Honda", "City"], ["Honda", "Amaze"]];
const DESIGNS: [string, string][] = [["U-Sports (Signature)", "2+1 year"], ["U-Sports (Emporio)", "2+1 year"], ["U-FOCUS", "1+1 year"], ["D3", "1+1 year"], ["Velora", "1+1 year"], ["Doble", "2+1 year"]];
const REJECT = [
    "The invoice photo is blurred — please upload a clear photo where the date and amount can be read.",
    "The UID entered doesn't match the one on the packaging. Please check the sticker and correct it.",
    "Car photo doesn't show the number plate. Please upload a photo with the registration visible.",
];

function rng(seed: number) {
    return () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
}

/* ---------- the data ---------- */

export function seedAsm(S: any) {
    const r = rng(20261209);
    const pick = <T,>(a: T[]) => a[Math.floor(r() * a.length)];
    const now = Date.now();
    const person = () => `${pick(FIRST_NAMES)} ${pick(LAST_NAMES)}`;
    const reg = () => `MP${10 + Math.floor(r() * 30)} ${String.fromCharCode(65 + Math.floor(r() * 26))}${String.fromCharCode(65 + Math.floor(r() * 26))} ${1000 + Math.floor(r() * 8999)}`;

    /* Warranties: the practice store's own (the franchise training's), the rest made here in the same form. */
    const warranties: any[] = [...S.warranties];
    let n = 0;
    for (const s of STORES) {
        if (!s.rate) continue;
        for (let ago = 0; ago < 365; ago++) {
            if (s.quiet && ago < s.quiet) continue;
            const rate = ago < 45 ? s.rate[0] : s.rate[1];
            const count = Math.floor(rate + r());
            for (let k = 0; k < count; k++) {
                const created = now - ago * DAY - Math.floor(r() * 10) * 3600_000;
                const status = ago < 3 && r() < 0.5 ? "pending" : r() < 0.08 ? "rejected" : "validated";
                const [make, model] = pick(CARS);
                const [design, term] = pick(DESIGNS);
                const customer = person();
                n++;
                warranties.push({
                    uid: String(9300000000000 + n * 7919), id: 20000 + n, product_type: "seat-cover", customer_name: customer,
                    customer_email: `${customer.split(" ")[0].toLowerCase()}${n}@example.com`, customer_phone: `97${String(10000000 + n * 104729).slice(-8)}`,
                    car_make: make, car_model: model, car_year: String(2019 + Math.floor(r() * 7)), registration_number: reg(),
                    purchase_date: istDay(created - DAY), product_details: { productName: design, storeName: s.name, manpowerName: person() },
                    status, validated_at: status === "validated" ? iso(created + DAY) : null, rejected_at: status === "rejected" ? iso(created + DAY) : null,
                    rejection_reason: status === "rejected" ? pick(REJECT) : null, created_at: iso(created), warranty_type: term,
                    vendor_details_id: s.id, vendor_store_name: s.name, vendor_city: s.city, vendor_state: STATE,
                });
            }
        }
    }

    /* Leads routed to the ASM's areas. */
    const AREAS = ["Vijay Nagar", "Palasia", "Rau", "Freeganj", "MP Nagar", "Kolar Road", "Dewas Naka", "Station Road"];
    const PINS = ["452010", "452001", "453331", "456010", "462011", "462042", "455001", "457001"];
    const leads = Array.from({ length: 72 }, (_, i) => {
        const ago = i < 4 ? i * 0.2 : Math.floor(i * 1.3 + r() * 2);
        const a = Math.floor(r() * AREAS.length);
        return {
            id: `tr-lead-${i + 1}`, created_at: iso(now - ago * DAY - Math.floor(r() * 8) * 3600_000),
            source: pick(["whatsapp", "whatsapp", "instagram", "ivr", "website", "sheet"]), customer_name: r() < 0.15 ? null : person(),
            customer_phone: `+91 96${String(10000000 + i * 15485863).slice(-8)}`, product: pick(["Seat Covers", "Seat Covers", "Mats", "Accessories"]),
            car_model: pick(CARS)[1], state: STATE, raw_area: AREAS[a], matched_area: a < 3 ? "Indore" : a < 6 ? "Bhopal" : "Dewas", pincode: PINS[a],
        };
    });

    /* POSM requests: the practice store's own, and the other stores'. */
    const line = (item_id: string, item_name: string, qty: number, stage: string, extra: any = {}) => ({
        item_id, item_name, qty, values: {}, display: [], note: null, approved_qty: stage === "pending" ? null : qty, line_status: stage, ...extra,
    });
    const sent = (ago: number) => ({ date: istDay(now - ago * DAY), courier: "DTDC", tracking: `D77${String(10000000 + ago * 7331).slice(-8)}` });
    const req = (id: number, s: Store, ago: number, status: string, role: string, items: any[], extra: any = {}) => ({
        id, ticket_id: `POSM-TR-${id}`, requirement: "", status, created_by_role: role, created_by_name: role === "asm" ? "Practice ASM" : role === "franchise" ? s.contact : null,
        created_at: iso(now - ago * DAY), updated_at: iso(now - Math.max(0, ago - 2) * DAY), urgent: 0, urgent_by: null, dispatch: null, delivery: null,
        items, history: [{ action: "sent", status: "open", at: iso(now - ago * DAY), by_role: role, by_name: role === "asm" ? "Practice ASM" : s.contact }],
        store_id: s.id, store_name: s.name, city: s.city, store_brands: s.brands, ...extra,
    });
    const [, sad, rca, sms, ccp, nws] = STORES;
    const posm: any[] = [
        req(7106, sad, 1, "open", "franchise", [line("jacket", "Sample Jacket", 10, "pending"), line("vcard", "Visiting Card", 200, "pending")]),
        req(7105, nws, 3, "open", "asm", [line("frp", "FRP", 1, "pending")], { urgent: 1, urgent_by: "Practice ASM (ASM)" }),
        req(7104, rca, 9, "approved", "franchise", [line("frp", "FRP", 1, "approved", { depot: "Indore depot" }), line("art", "Art work", 1, "approved")]),
        req(7103, sms, 16, "dispatched", "franchise", [line("jacket", "Sample Jacket", 6, "dispatched", { dispatch: sent(5) })], { dispatch: sent(5) }),
        req(7102, ccp, 40, "delivered", "distributor", [line("vcard", "Visiting Card", 100, "delivered", { dispatch: sent(33), delivered_at: iso(now - 29 * DAY), delivered_by: "franchise" })], { dispatch: sent(33), created_by_name: "Practice Distributors" }),
        ...S.posmRequests.map((x: any) => ({ urgent: 0, urgent_by: null, ...x, store_id: STORE_DETAILS_ID, store_name: STORES[0].name, city: STORES[0].city, store_brands: "AF" })),
    ];
    S.posmMessages[7104] = [
        { id: 1, sender_role: "franchise", sender_name: rca.contact, message: "Please send the FRP in Black / Red.", attachments: [], created_at: iso(now - 8 * DAY) },
        { id: 2, sender_role: "admin", sender_name: "Head office", message: "Noted. It goes from the Indore depot this week.", attachments: [], created_at: iso(now - 6 * DAY) },
    ];

    /* What each store has been sent (the POSM sheets' lines). */
    let ln = 0;
    const pl = (s: Store, item: string, qty: number, status: string, source: string, reqAgo: number, sentAgo: number | null, extra: Partial<PLine> = {}): PLine => ({
        id: `tr-pl-${++ln}`, store_id: s.id, source, item, qty, status, request_date: istDay(now - reqAgo * DAY),
        dispatch_date: sentAgo === null ? null : istDay(now - sentAgo * DAY), expected_dispatch: null, reason: null, urgent: false, urgent_by: null, ...extra,
    });
    const plant = "Plant - Indore depot", noida = "Noida office";
    const lines: PLine[] = [
        pl(STORES[0], "FRP", 1, "Delivered", plant, 150, 140), pl(STORES[0], "Sample Jacket", 10, "Delivered", plant, 150, 140), pl(STORES[0], "Sample Jacket", 4, "In Transit", plant, 9, 3),
        pl(STORES[0], "FRP", 1, "WIP", plant, 6, null, { expected_dispatch: istDay(now + 4 * DAY) }), pl(STORES[0], "Visiting Card", 200, "Delivered", noida, 60, 55),
        pl(sad, "FRP", 2, "Delivered", plant, 200, 190), pl(sad, "Sample Jacket", 20, "Delivered", plant, 200, 190), pl(sad, "Calendar", 5, "Delivered", noida, 30, 25),
        pl(sad, "Sample Jacket", 10, "WIP", plant, 12, null, { expected_dispatch: istDay(now - 3 * DAY) }),
        pl(rca, "FRP", 1, "Delivered", plant, 90, 80), pl(rca, "Brochure", 50, "Delivered", noida, 45, 40), pl(rca, "FRP", 1, "Ready to dispatch", plant, 9, null, { expected_dispatch: istDay(now + DAY) }),
        pl(sms, "FRP", 1, "Delivered", plant, 120, 110), pl(sms, "Sample Jacket", 22, "Delivered", plant, 120, 110), pl(sms, "Sample Jacket", 6, "Dispatched", noida, 16, 5),
        pl(ccp, "Visiting Card", 100, "Delivered", noida, 40, 33), pl(ccp, "Swatch / Shade Book", 1, "Delivered", noida, 160, 150),
        pl(nws, "FRP", 1, "Not updated", plant, 3, null, { urgent: true, urgent_by: "Practice ASM (ASM)" }),
    ];

    /* Complaints the stores raised (and one the ASM raised for a store). */
    const grievance = (id: number, s: Store, ago: number, category: string, subject: string, description: string, status: string, extra: any = {}) => ({
        id, ticket_id: `GRV-TR-${id}`, source_type: "franchise", category, sub_category: null, subject, description, attachments: [], status, priority: "normal",
        warranty_uid: null, department: null, department_details: null, franchise_remarks: null, admin_remarks: null, assigned_to: null,
        customer_rating: null, customer_feedback: null, customer_name: s.contact, customer_phone: s.phone, created_by_role: "franchise", created_by_name: s.contact,
        created_at: iso(now - ago * DAY), resolved_at: status === "resolved" ? iso(now - (ago - 3) * DAY) : null, remarks: [] as any[],
        store_id: s.id, store_name: s.name, city: s.city, ...extra,
    });
    const grievances = [
        grievance(8204, sad, 2, "seat_cover", "Wrong colour received in the last consignment", "Ordered Black / Red, received Black / Beige for 3 sets.", "submitted"),
        grievance(8203, sms, 6, "software_issue", "Cannot upload the invoice photo", "The upload keeps spinning on the warranty form.", "under_review", { admin_remarks: "Our team is checking it with the store." }),
        grievance(8202, rca, 12, "mats", "Mats short by 2 pieces", "Two mat sets came with one piece missing.", "in_progress",
            { remarks: [{ added_by: "asm", added_by_name: "Practice ASM", remark: "Visited the store, the pieces are missing. Please send them with the next lot.", created_at: iso(now - 10 * DAY) }] }),
        grievance(8201, ccp, 35, "accessories", "Late delivery of the accessories order", "The order took 18 days to arrive.", "resolved", { admin_remarks: "Courier delay. Store informed." }),
    ];

    /* Store audits. */
    const audit = (i: number, s: Store, ago: number, a: any) => ({
        id: `tr-audit-${i}`, vendor_details_id: s.id, store_id: s.id, channel: "whatsapp", audited_by_name: "Practice ASM", audit_date: istDay(now - ago * DAY),
        audit_month: istDay(now - ago * DAY).slice(0, 7), contact_person: s.contact, online_presence_other: null, support_details: null, review_status: "new",
        submitted_at: iso(now - ago * DAY), ...a,
    });
    const audits = [
        audit(1, sad, 8, { signage_status: "installed_working", online_presence: "instagram,google", footfall: "200-250 customers/month", seat_covers_stock: "150-200", products_stocked: "seat_covers,mats,accessories", last_month_business: "3.2 Lakh", staff_training: "already_trained", warranty_registration: "yes", support_needed: "no" }),
        audit(2, rca, 20, { signage_status: "installed_not_working", online_presence: "whatsapp_group", footfall: "100-150 customers/month", seat_covers_stock: "60-80", products_stocked: "seat_covers,mats", last_month_business: "1.4 Lakh", staff_training: "training_required", warranty_registration: "yes", support_needed: "yes", support_details: "Signage light needs repair; staff training on new designs." }),
        audit(3, STORES[0], 34, { signage_status: "installed_working", online_presence: "google", footfall: "150 customers/month", seat_covers_stock: "100-120", products_stocked: "seat_covers,light_utility", last_month_business: "2.1 Lakh", staff_training: "already_trained", warranty_registration: "yes", support_needed: "no" }),
        audit(4, sms, 70, { signage_status: "not_installed", online_presence: "offline_only", footfall: "80 customers/month", seat_covers_stock: "40", products_stocked: "seat_covers", last_month_business: "0.8 Lakh", staff_training: "training_required", warranty_registration: "no", support_needed: "yes", support_details: "Needs signage and warranty registration help." }),
    ];

    /* Warranty claims of the stores (the claims screens' rows). */
    const claim = (id: number, s: Store, ago: number, status: string, problem: string, type: string, via: string, waiting: string | null, car: [string, string]) => ({
        id, claim_no: `WC-${String(id).padStart(4, "0")}`, kind: problem === "fitment_alteration" ? "alteration" : "warranty", request_type: type, raised_via: via,
        status, status_text: (STATUS_TEXT as any)[status] ?? status, problem, problem_text: PROBLEMS[problem]?.label ?? problem, waiting_on: waiting,
        created_at: iso(now - ago * DAY), store_id: s.id, store_name: s.name, vehicle: { make: car[0], model: car[1] },
    });
    const claims = [
        claim(9406, sad, 1, "verify", "stitch_issue", "warranty", "web", "the store", ["Hyundai", "Creta"]),
        claim(9405, rca, 4, "review", "peel_off", "warranty", "store", "the plant", ["Tata", "Nexon"]),
        claim(9404, sms, 7, "consent", "cut_mark", "chargeable", "store", "the customer", ["Kia", "Sonet"]),
        claim(9403, sad, 15, "production", "pu_tear", "warranty", "store", "the plant", ["Honda", "City"]),
        claim(9402, STORES[0], 22, "dispatched", "wrinkles", "unregistered", "store", "the store", ["Mahindra", "XUV700"]),
        claim(9401, ccp, 48, "closed", "hole", "warranty", "web", null, ["Toyota", "Innova Crysta"]),
    ];

    /* Old (pre-portal) warranties: the practice store's, and a few of Royal Car Accessories'. */
    const old = [
        ...seedOldWarranties(STORES[0].name).map((o: any) => ({ ...o, store_id: STORES[0].id })),
        ...seedOldWarranties(rca.name).slice(0, 18).map((o: any, i: number) => ({ ...o, id: 9500 + i, uid: `3${o.uid.slice(1)}`, store_id: rca.id, customer_name: person() })),
    ];

    /* Orders the stores placed with their distributor. */
    const order = (i: number, s: Store, ago: number, status: string, total: number, items: number, qty: number, extra: any = {}) => ({
        id: `tr-ord-${i}`, status, total_amount: total, created: istDay(now - ago * DAY), docket_id: ["shipped", "delivered"].includes(status) ? `D88${100000 + i * 37}` : null,
        decline_reason: null, store_id: s.id, store_name: s.name, city: s.city, distributor: "Practice Distributors", items, qty, ...extra,
    });
    const orders = [
        order(1, sad, 0.5, "pending", 48500, 4, 22), order(2, STORES[0], 3, "confirmed", 26200, 3, 12), order(3, rca, 6, "shipped", 31800, 5, 15),
        order(4, sms, 12, "delivered", 18900, 2, 9), order(5, ccp, 20, "declined", 12400, 2, 6, { decline_reason: "Out of stock for this design; will ship next week." }),
        order(6, sad, 28, "delivered", 55100, 6, 30),
    ];

    /* Monthly review & feedback: three stores answered this month. */
    const fbMonth = istDay(now).slice(0, 7);
    const answer = (stars: number, nps: number, portal: number, stock: boolean, note: string) => [
        { qid: "rating", label: "How was the support from head office this month?", type: "rating", value: stars },
        { qid: "nps", label: "How likely are you to recommend Autoform to another store?", type: "nps", value: nps },
        { qid: "portal", label: "Portal", type: "scale", value: portal },
        { qid: "stock", label: "Did you get your stock on time?", type: "yesno", value: stock },
        { qid: "suggestion", label: "Any suggestion/Feedback ?", type: "textarea", value: note },
    ];
    const feedback = [
        { id: "tr-fb-1", store_id: sad.id, month: fbMonth, submitted: istDay(now - 2 * DAY), answers: answer(5, 9, 9, true, "New designs are selling well. Please add more Velora colours.") },
        { id: "tr-fb-2", store_id: rca.id, month: fbMonth, submitted: istDay(now - 4 * DAY), answers: answer(3, 7, 7, false, "Mats came late twice this month.") },
        { id: "tr-fb-3", store_id: STORES[0].id, month: fbMonth, submitted: istDay(now - 5 * DAY), answers: answer(4, 8, 8, true, "") },
    ];

    /* Buy More (Option 2) and Sell More (Option 1). */
    const inv = (i: number, s: Store, ago: number, sets: any, status: string, by: "store" | "distributor" | "admin", note: string | null = null) => ({
        id: `tr-binv-${i}`, store_id: s.id, invoice_no: `INV-${3100 + i}`, invoice_date: istDay(now - (ago + 1) * DAY), sets: { ...noSets(), ...sets }, status, review_note: note,
        reviewed_at: status === "pending" ? null : iso(now - (ago - 1) * DAY), created_at: iso(now - ago * DAY), added_by: by,
    });
    const buyInvoices = [
        inv(1, sad, 40, { other: 20 }, "approved", "store"), inv(2, sad, 25, { velora: 4, doble: 1, signature: 1, emporio: 1, other: 6 }, "approved", "distributor"),
        inv(3, sad, 3, { other: 8 }, "pending", "store"), inv(4, rca, 30, { other: 12 }, "approved", "store"), inv(5, rca, 9, { other: 3 }, "rejected", "store", "The invoice photo is cut off. Please add the whole page."),
        inv(6, sms, 14, { velora: 2, other: 5 }, "approved", "admin"), inv(7, STORES[0], 18, { other: 9 }, "approved", "store"), inv(8, STORES[0], 1, { signature: 1, emporio: 1 }, "pending", "store"),
    ];
    const freeSets = [{ store_id: rca.id, status: "requested", pick: { offer1: 1, offer2: 0 }, offer1_qty: 1, offer2_qty: 0, used: { ...noSets(), other: 12 } }];
    const sellMore = [
        { store_id: STORES[0].id, target: 120, points: 96, warranties: 24, due_sets: 0, reward: null, reward_sets: null },
        { store_id: ccp.id, target: 80, points: 92, warranties: 23, due_sets: 2, reward: null, reward_sets: null },
    ];

    /* Another scheme with a leaderboard (as Plan Karo Save Karo). */
    const CLUBS = [
        { id: "gold", name: "Gold Club", min: 300, icon: "crown", color: "gold" },
        { id: "silver", name: "Silver Club", min: 150, icon: "medal", color: "silver" },
        { id: "bronze", name: "Bronze Club", min: 50, icon: "award", color: "bronze" },
    ];
    const clubOf = (score: number) => CLUBS.find(c => score >= c.min) ?? null;
    const board = [
        { s: sad, rank: 3, score: 340, approved: 11, waiting: 1, paid: true, delivery: "dispatched" },
        { s: STORES[0], rank: 9, score: 180, approved: 6, waiting: 0, paid: false, delivery: null },
        { s: rca, rank: 17, score: 95, approved: 3, waiting: 2, paid: false, delivery: null },
        { s: sms, rank: 31, score: 20, approved: 1, waiting: 0, paid: false, delivery: null },
    ];
    const months = (score: number) => [{ month: istDay(now - 31 * DAY).slice(0, 7), points: Math.round(score * 0.6) }, { month: istDay(now).slice(0, 7), points: Math.round(score * 0.4) }];
    const planKaro = {
        id: "tr-scheme-pk", title: "Plan Karo Save Karo (practice)", status: "published", starts_on: istDay(now - 70 * DAY), ends_on: istDay(now + 110 * DAY),
        stores_ranked: 48, joined: 5, entries_waiting: 3,
        rows: board.map(b => {
            const club = clubOf(b.score);
            return {
                store_id: b.s.id, store_name: b.s.name, city: b.s.city, rank: b.rank, score: b.score, approved: b.approved, club, reward: club?.id === "gold" ? "Weekend trip for two" : club?.id === "silver" ? "₹5,000 voucher" : null,
                paid: b.paid, delivery: b.delivery, waiting: b.waiting, months: months(b.score),
            };
        }),
        not_started: [{ store_id: ccp.id, store_name: ccp.name, city: ccp.city }],
    };

    /* Franchise enquiries given to the ASM. */
    const enquiry = (id: number, ago: number, name: string, mobile: string, pincode: string, location: string, status: string, extra: any = {}) => ({
        id: String(id), enquiry_no: `FE-TR-${id}`, source: "website", name, mobile, email: `${name.split(" ")[0].toLowerCase()}@example.com`, city: location.split(", ")[0], state: location.split(", ")[1], pincode, location,
        store_name: null, store_area: null, category: "4-Wheeler", site_status: "New", received_at: iso(now - ago * DAY), asm_id: "tr-asm", asm_name: "Practice ASM",
        asm_by: "Pincode", admin_only: false, status, applied_brand: null, filled_by: null, filled_at: null, form_sent_at: null, updated_at: iso(now - ago * DAY),
        application: null, assessment: null, history: [{ at: iso(now - ago * DAY), what: "Received from the website", from: "website", asm: "Practice ASM", pincode, ok: true }],
        filled_by_name: null, form_sent_by: null, form_link: null, ...extra,
    });
    const enquiries = [
        enquiry(51, 0.3, "Vikas Rathore", "9611100021", "452010", "Indore, Madhya Pradesh", "new"),
        enquiry(50, 3, "Kavita Mishra", "9611100022", "462011", "Bhopal, Madhya Pradesh", "form_sent", { form_sent_at: iso(now - 2 * DAY), form_sent_by: "Practice ASM" }),
        enquiry(49, 9, "Harpreet Singh", "9611100023", "456010", "Ujjain, Madhya Pradesh", "form_filled", {
            filled_by: "applicant", filled_at: iso(now - 6 * DAY), applied_brand: "AF", store_name: "Singh Car Studio",
            application: {
                brand: "AF", client_name: "Harpreet Singh", email: "harpreet@example.com", qualification: "Graduate", experience_years: 6, counter_person: "Owner",
                store_name: "Singh Car Studio", ownership_type: "Proprietor", annual_turnover_lakh: 45, monthly_business_lakh: 4, gst_number: null, gst_certificate: null,
                address: "22, Freeganj Main Road", pincode: "456010", landmark: "Near Tower Chowk", shop_size_sqft: 900, premises: "Rented",
                road_distance_m: 5, parking_cars: 4, view_blocked: "No", view_photo: null, store_images: [],
            },
        }),
    ];

    /* Expense claims and the quarter's budget. */
    const ec = (i: number, ago: number, days: number, from: string, to: string, status: string, total: number, approved: number | null, extra: any = {}) => ({
        id: `tr-exp-${i}`, claim_number: `EXP-TR-${100 + i}`, type: "tour", status, start_date: istDay(now - ago * DAY), end_date: istDay(now - (ago - days) * DAY),
        from_place: from, to_place: to, travel_mode: "Bus", tickets_by: "self", one_way: false, hotel_stay: days > 0, hotel_nights: days > 0 ? days : null, hotel_persons: days > 0 ? 1 : null,
        total_amount: total, approved_amount: approved, remarks: null, review_note: null, reviewed_by_name: status === "submitted" ? null : "HR",
        reviewed_at: status === "submitted" ? null : iso(now - (ago - 3) * DAY), created_at: iso(now - (ago - days - 1) * DAY),
        items: [
            { id: `tr-ei-${i}-1`, kind: "onward", from_place: from, to_place: to, description: null, amount: Math.round(total * 0.3), approved_amount: approved === null ? null : Math.round(approved * 0.3), attachment_url: null },
            { id: `tr-ei-${i}-2`, kind: "return", from_place: to, to_place: from, description: null, amount: Math.round(total * 0.3), approved_amount: approved === null ? null : Math.round(approved * 0.3), attachment_url: null },
            ...(days > 0 ? [{ id: `tr-ei-${i}-3`, kind: "hotel", from_place: null, to_place: null, description: `${days} night${days === 1 ? "" : "s"}`, amount: total - 2 * Math.round(total * 0.3), approved_amount: approved === null ? null : approved - 2 * Math.round(approved * 0.3), attachment_url: null }] : []),
        ],
        ...extra,
    });
    const expenses = [
        ec(3, 4, 1, "Indore", "Bhopal", "submitted", 4200, null),
        ec(2, 15, 2, "Indore", "Ratlam", "approved", 6100, 5800, { review_note: "Hotel capped at the allowed rate." }),
        ec(1, 40, 0, "Indore", "Dewas", "paid", 900, 900, { paid_on: istDay(now - 30 * DAY), payment_ref: "NEFT-TR-2211", paid_by_name: "Accounts" }),
    ];

    return {
        profile: { id: "tr-asm", name: "Practice ASM", phone_number: "9800000099", email: "asm@training.example.com", photo_url: null as string | null },
        areas: [
            { id: "tr-area-1", area_label: "Indore district", kind: "district", state: STATE, district: "Indore", pincode: null, pincodes: 64 },
            { id: "tr-area-2", area_label: "Bhopal district", kind: "district", state: STATE, district: "Bhopal", pincode: null, pincodes: 41 },
            { id: "tr-area-3", area_label: "456010 · Ujjain", kind: "pincode", state: STATE, district: "Ujjain", pincode: "456010", pincodes: 1 },
        ],
        warranties, leads, posm, lines, grievances, audits, claims, old, orders, feedback, buyInvoices, freeSets, sellMore, planKaro, enquiries, expenses,
    };
}

/* ---------- the routes ---------- */

type On = (method: string, path: string, handler: (c: any) => any) => void;
interface Deps {
    fail: (status: number, message: string) => never; nextId: () => number; now: () => number;
    fileUrls: (form: FormData | null, match: (k: string) => boolean) => string[];
    displayOf: (itemId: string, values: any) => any[];
}

export function registerAsmRoutes(on: On, S: any, d: Deps) {
    const A = seedAsm(S);
    S.asm = A;
    const today = () => istDay(d.now());
    const store = (id: string) => STORES.find(s => s.id === id) ?? d.fail(404, "Store not found");
    const ASM_NAME = () => A.profile.name;
    const day = (v: string | null | undefined) => (v ? istDay(Date.parse(v)) : null);
    const statusOf = (w: any) => (w.status === "pending_vendor" ? "pending" : w.status);
    const brandsOf = (s: Store) => (s.brands === "AFAC" ? ["AF", "AC"] : [s.brands]);

    /* A store as the store list and store page receive it, from its warranties and open requests. */
    const summary = (s: Store) => {
        const ws = A.warranties.filter((w: any) => w.vendor_details_id === s.id);
        const t = today();
        const lastMonth = istDay(Date.parse(`${t.slice(0, 7)}-01T00:00:00Z`) - DAY).slice(0, 7);
        const at = (w: any) => Date.parse(w.created_at);
        const weekly = Array.from({ length: 12 }, (_, i) => ws.filter((w: any) => { const ago = (d.now() - at(w)) / DAY; return ago >= (11 - i) * 7 && ago < (12 - i) * 7; }).length);
        const posmOpen = A.posm.filter((r: any) => r.store_id === s.id && !["delivered", "closed", "rejected"].includes(r.status));
        const grvOpen = A.grievances.filter((g: any) => g.store_id === s.id && !["resolved", "rejected"].includes(g.status));
        const oldest = (xs: any[]) => (xs.length ? xs.map(x => x.created_at).sort()[0] : null);
        const last = ws.map((w: any) => w.created_at).sort().pop() ?? null;
        return {
            vendor_details_id: s.id, user_id: `${s.id}-user`, store_name: s.name, store_code: s.code, store_email: `${s.code.toLowerCase()}@training.example.com`,
            city: s.city, state: STATE, store_brands: s.brands, contact_name: s.contact, phone_number: s.phone, email: `${s.code.toLowerCase()}@training.example.com`,
            is_franchise: s.franchise, is_distributor: !s.franchise, is_verified: s.verified, is_active: s.active,
            warranties_total: ws.length, warranties_approved: ws.filter((w: any) => w.status === "validated").length,
            warranties_pending: ws.filter((w: any) => statusOf(w) === "pending").length, warranties_rejected: ws.filter((w: any) => w.status === "rejected").length,
            warranties_this_month: ws.filter((w: any) => istDay(at(w)).startsWith(t.slice(0, 7))).length,
            warranties_last_month: ws.filter((w: any) => istDay(at(w)).startsWith(lastMonth)).length,
            last_warranty_at: last, posm_open: posmOpen.length, posm_oldest_open_at: oldest(posmOpen), grievances_open: grvOpen.length, grievances_oldest_open_at: oldest(grvOpen), weekly,
        };
    };

    const posmRows = () => {
        const six = d.now() - 182 * DAY;
        const w6 = new Map(STORES.map(s => [s.id, A.warranties.filter((w: any) => w.vendor_details_id === s.id && w.status !== "rejected" && Date.parse(w.created_at) >= six).length]));
        return posmByStore(STORES.map(s => s.id), A.lines, new Map(), w6, today());
    };

    /* Sell More / Buy More for the ASM's stores, on the server's free-set rules. */
    const schemes = () => {
        const t = today();
        const buy = STORES.filter(s => s.franchise).map(s => {
            const mine = A.buyInvoices.filter((i: any) => i.store_id === s.id);
            if (!mine.length) return null;
            const approved = mine.filter((i: any) => i.status === "approved").reduce((x: any, i: any) => addSets(x, i.sets), noSets());
            const claims = A.freeSets.filter((c: any) => c.store_id === s.id);
            const available = subtractSets(approved, claims.reduce((x: any, c: any) => addSets(x, c.used), noSets()));
            const e = eligibility(available);
            const asked = claims.find((c: any) => c.status === "requested");
            return {
                store_id: s.id, store_name: s.name, city: s.city, distributors: ["Practice Distributors"], approved_sets: setsTotal(approved), available_sets: e.total,
                offer1: e.offer1, offer2_ready: e.offer2_ready, ready: e.offer1.ready || e.offer2_ready, offer1_count: e.split.twelve, offer2_count: e.split.mixes,
                asked: asked ? asked.pick : null, free_sets: claims.filter((c: any) => c.status !== "rejected").reduce((n: number, c: any) => n + c.offer1_qty + c.offer2_qty, 0),
                waiting_sets: mine.filter((i: any) => i.status === "pending").reduce((n: number, i: any) => n + setsTotal(i.sets), 0), requests: claims.filter((c: any) => c.status === "requested").length,
            };
        }).filter(Boolean) as any[];
        const month = { key: t.slice(0, 7), label: new Date(`${t}T00:00:00Z`).toLocaleDateString("en-IN", { month: "short", year: "numeric", timeZone: "UTC" }) };
        const sell = A.sellMore.map((x: any) => {
            const s = store(x.store_id);
            return { ...x, store_name: s.name, city: s.city, month: month.key, history: [{ key: month.key, label: month.label, target: x.target, points: x.points, reward: x.reward }] };
        });
        const invoices = A.buyInvoices.map((i: any) => {
            const s = store(i.store_id);
            return {
                id: i.id, store_id: s.id, store_name: s.name, city: s.city, invoice_no: i.invoice_no, invoice_date: i.invoice_date, sets: setsTotal(i.sets), kinds: i.sets,
                status: i.status, review_note: i.review_note, added: day(i.created_at), reviewed: i.status === "pending" ? null : day(i.reviewed_at),
                added_by: i.added_by === "distributor" ? "Distributor: Practice Distributors" : i.added_by === "admin" ? "Head office" : "Store", added_kind: i.added_by,
            };
        }).sort((a: any, b: any) => (b.added ?? "").localeCompare(a.added ?? ""));
        return {
            program: { title: SELL_MORE_PROGRAM, live: true, starts_on: istDay(d.now() - 60 * DAY), ends_on: istDay(d.now() + 120 * DAY) },
            month, sell_more: sell, buy_more: buy, invoices, others: [A.planKaro],
        };
    };

    const claimsTotals = () => {
        const pending = A.expenses.filter((c: any) => c.status === "submitted");
        return { pending: pending.length, amount: pending.reduce((n: number, c: any) => n + c.total_amount, 0) };
    };

    /* ---- home, profile, areas, leads, stores ---- */

    on("GET", "/asm-portal/summary", () => {
        const t = today();
        const at = (l: any) => istDay(Date.parse(l.created_at));
        return {
            success: true, areas: A.areas.length, stores: STORES.length, claims: claimsTotals(),
            leads: { total: A.leads.length, today: A.leads.filter((l: any) => at(l) === t).length, week: A.leads.filter((l: any) => d.now() - Date.parse(l.created_at) < 7 * DAY).length, this_month: A.leads.filter((l: any) => at(l).startsWith(t.slice(0, 7))).length },
        };
    });
    on("GET", "/asm-portal/profile", () => ({ success: true, profile: A.profile }));
    on("PUT", "/asm-portal/profile", ({ body }: any) => {
        const name = String(body.name ?? "").replace(/\s+/g, " ").trim();
        if (name.length < 2) d.fail(400, "Enter your name");
        A.profile.name = name;
        S.user.name = name;
        return { success: true, name };
    });
    on("POST", "/asm-portal/profile/photo", ({ form }: any) => {
        const [url] = d.fileUrls(form, () => true);
        if (!url) d.fail(400, "Choose a photo");
        A.profile.photo_url = url;
        return { success: true, photo_url: url };
    });
    on("DELETE", "/asm-portal/profile/photo", () => { A.profile.photo_url = null; return { success: true }; });
    on("GET", "/asm-portal/areas", () => ({ success: true, areas: A.areas }));
    on("GET", "/asm-portal/leads", () => ({ success: true, leads: [...A.leads].sort((a: any, b: any) => b.created_at.localeCompare(a.created_at)) }));
    on("GET", "/asm-portal/stores", () => ({ success: true, stores: STORES.map(summary) }));
    on("GET", "/asm-portal/stores/:id", ({ p }: any) => {
        const s = store(p[0]);
        return {
            success: true, store: summary(s),
            posm: A.posm.filter((r: any) => r.store_id === s.id).map((r: any) => ({ ...r, messages: S.posmMessages[r.id] ?? [] })),
            grievances: A.grievances.filter((g: any) => g.store_id === s.id),
        };
    });

    /* ---- alerts and schemes ---- */

    on("GET", "/asm-portal/alerts", () => {
        const s = schemes();
        const rejected30 = (id: string) => A.warranties.filter((w: any) => w.vendor_details_id === id && w.status === "rejected" && d.now() - Date.parse(w.rejected_at ?? w.created_at) < 30 * DAY).length;
        return {
            success: true,
            alerts: asmAlerts({
                today: today(),
                stores: STORES.map(x => ({
                    store_id: x.id, store_name: x.name, city: x.city, live: live(x), pending_approval: !x.verified, is_franchise: x.franchise,
                    last_warranty: day(summary(x).last_warranty_at), rejected_30d: rejected30(x.id),
                })),
                posm: posmRows(), sellMore: s.sell_more, buyMore: s.buy_more, programLive: true,
            }),
        };
    });
    on("GET", "/asm-portal/schemes", () => ({ success: true, ...schemes() }));

    /* ---- POSM ---- */

    on("GET", "/asm-portal/posm-sent", () => ({
        success: true, stores: posmRows().map(r => { const s = store(r.store_id); return { ...r, store_name: s.name, city: s.city, store_brands: s.brands }; }),
    }));
    on("GET", "/asm-portal/stores/:id/posm-sent", ({ p }: any) => {
        const s = store(p[0]);
        const key = (l: PLine) => l.dispatch_date ?? l.request_date ?? "";
        return {
            success: true, summary: posmRows().find(r => r.store_id === s.id) ?? null,
            lines: A.lines.filter((l: PLine) => l.store_id === s.id).sort((a: PLine, b: PLine) => key(b).localeCompare(key(a))).map((l: PLine) => ({ ...l, from: l.source.replace("Plant - ", "") })),
        };
    });
    on("PUT", "/asm-portal/posm-lines/urgent", ({ body }: any) => {
        const ids: string[] = Array.isArray(body.line_ids) ? body.line_ids.map(String) : [];
        const urgent = Boolean(body.urgent);
        const hit = A.lines.filter((l: PLine) => ids.includes(l.id));
        if (!hit.length) d.fail(404, "Line not found");
        for (const l of hit) { l.urgent = urgent; l.urgent_by = urgent ? `${ASM_NAME()} (ASM)` : null; }
        return { success: true, urgent, urgent_by: urgent ? `${ASM_NAME()} (ASM)` : null, message: urgent ? "Marked urgent. In the live portal the plant sees it first." : "No longer urgent." };
    });
    const what = (r: any) => (r.items ?? []).map((l: any) => `${l.item_name ?? l.item_id}${l.qty ? ` × ${l.approved_qty && l.approved_qty > 0 ? l.approved_qty : l.qty}` : ""}`).join(", ") || String(r.requirement ?? "").slice(0, 160);
    on("GET", "/asm-portal/posm-requests", () => ({
        success: true,
        requests: [...A.posm].sort((a: any, b: any) => b.created_at.localeCompare(a.created_at)).map((r: any) => ({
            id: r.id, ticket_id: r.ticket_id, status: r.status ?? "open", urgent: Boolean(r.urgent), urgent_by: r.urgent_by ?? null, created_by_role: r.created_by_role,
            created_by_name: r.created_by_name ?? null, created: day(r.created_at), updated: day(r.updated_at), store_id: r.store_id, store_name: r.store_name, city: r.city,
            store_brands: r.store_brands, what: what(r),
        })),
    }));
    const posmOf = (id: string) => A.posm.find((r: any) => String(r.id) === id) ?? d.fail(404, "Request not found");
    on("GET", "/asm-portal/posm/:id", ({ p }: any) => {
        const r = posmOf(p[0]);
        return { success: true, data: { ...r, franchise_id: r.store_id, allowed_brands: r.store_brands, messages: S.posmMessages[r.id] ?? [] } };
    });
    on("PUT", "/asm-portal/posm/:id/urgent", ({ p, body }: any) => {
        const r = posmOf(p[0]);
        if (["delivered", "closed", "rejected"].includes(r.status)) d.fail(400, "This request is finished.");
        r.urgent = body.urgent ? 1 : 0;
        r.urgent_by = body.urgent ? `${ASM_NAME()} (ASM)` : null;
        return { success: true, urgent: Boolean(r.urgent), urgent_by: r.urgent_by };
    });
    on("POST", "/asm-portal/posm/:id/messages", ({ p, body, form }: any) => {
        const r = posmOf(p[0]);
        const text = String(body.message ?? "").trim();
        const files = d.fileUrls(form, k => k === "attachments");
        if (!text && !files.length) d.fail(400, "Write a message");
        (S.posmMessages[r.id] ??= []).push({ id: d.nextId(), sender_role: "asm", sender_name: ASM_NAME(), message: text, attachments: files, created_at: iso(d.now()) });
        r.updated_at = iso(d.now());
        return { success: true };
    });
    on("GET", "/asm-portal/stores/:id/posm-catalog", ({ p }: any) => {
        const s = store(p[0]);
        return { success: true, data: { catalog: LIVE_POSM_CATALOG, brands: brandsOf(s), usage: usageFrom(A.posm.filter((r: any) => r.store_id === s.id), new Date(d.now())) } };
    });
    on("POST", "/asm-portal/stores/:id/posm", ({ p, body, form }: any) => {
        const s = store(p[0]);
        const lines = JSON.parse(body.items || "[]");
        if (!lines.length) d.fail(400, "Pick at least one item");
        const id = Math.max(7106, ...A.posm.map((r: any) => Number(r.id) || 0)) + 1;
        const ticketId = `POSM-TR-${id}`;
        const urgent = String(body.urgent) === "true";
        A.posm.unshift({
            id, ticket_id: ticketId, requirement: body.note || "", status: "open", created_by_role: "asm", created_by_name: ASM_NAME(),
            created_at: iso(d.now()), updated_at: iso(d.now()), urgent: urgent ? 1 : 0, urgent_by: urgent ? `${ASM_NAME()} (ASM)` : null, dispatch: null, delivery: null,
            items: lines.map((l: any, i: number) => ({ ...l, display: d.displayOf(l.item_id, l.values), files: d.fileUrls(form, k => k.startsWith(`line_${i}_`)), approved_qty: null, line_status: "pending", note: null })),
            history: [{ action: "sent", status: "open", at: iso(d.now()), by_role: "asm", by_name: ASM_NAME() }],
            store_id: s.id, store_name: s.name, city: s.city, store_brands: s.brands,
        });
        S.posmMessages[id] = [];
        return { success: true, data: { ticketId, id }, message: `Raised for ${s.name}. In the live portal head office reviews it, and the store is told.` };
    });

    /* ---- complaints ---- */

    on("GET", "/asm-portal/grievance-categories", () => ({ success: true, categories: S.grievanceCategories.map((c: any) => ({ value: c.value, label: c.label })) }));
    on("GET", "/asm-portal/grievances", () => ({
        success: true,
        grievances: [...A.grievances].sort((a: any, b: any) => b.created_at.localeCompare(a.created_at)).map((g: any) => ({
            id: g.id, ticket_id: g.ticket_id, source_type: g.source_type, category: g.category, sub_category: g.sub_category, subject: g.subject, status: g.status,
            priority: g.priority, created_by_role: g.created_by_role, created_by_name: g.created_by_name, created: day(g.created_at), resolved: day(g.resolved_at),
            store_id: g.store_id, store_name: g.store_name, city: g.city,
        })),
    }));
    const grievanceOf = (id: string) => A.grievances.find((g: any) => String(g.id) === id) ?? d.fail(404, "Complaint not found");
    on("GET", "/asm-portal/grievances/:id", ({ p }: any) => ({ success: true, data: grievanceOf(p[0]) }));
    on("GET", "/asm-portal/grievances/:id/remarks", ({ p }: any) => ({ success: true, data: grievanceOf(p[0]).remarks }));
    on("POST", "/asm-portal/grievances/:id/remarks", ({ p, body }: any) => {
        const g = grievanceOf(p[0]);
        const text = String(body.remarks ?? "").trim();
        if (!text) d.fail(400, "Write a remark");
        g.remarks.push({ id: d.nextId(), grievance_id: g.id, added_by: "asm", added_by_name: ASM_NAME(), remark: text, created_at: iso(d.now()) });
        return { success: true, message: "Remark added" };
    });
    on("POST", "/asm-portal/stores/:id/grievances", ({ p, body, form }: any) => {
        const s = store(p[0]);
        if (!body.category || !String(body.subject ?? "").trim() || !String(body.description ?? "").trim()) d.fail(400, "Fill the category, subject and description");
        const id = Math.max(...A.grievances.map((g: any) => Number(g.id) || 0)) + 1;
        A.grievances.unshift({
            id, ticket_id: `GRV-TR-${id}`, source_type: "franchise", category: body.category, sub_category: null, subject: String(body.subject).trim(), description: String(body.description).trim(),
            attachments: d.fileUrls(form, k => k === "attachments"), status: "submitted", priority: "normal", warranty_uid: null, department: null, department_details: null,
            franchise_remarks: null, admin_remarks: null, assigned_to: null, customer_rating: null, customer_feedback: null, customer_name: s.contact, customer_phone: s.phone,
            created_by_role: "asm", created_by_name: ASM_NAME(), created_at: iso(d.now()), resolved_at: null, remarks: [], store_id: s.id, store_name: s.name, city: s.city,
        });
        return { success: true, data: { ticketId: `GRV-TR-${id}` }, message: `Raised for ${s.name}. In the live portal it goes to the right team and the store is told.` };
    });

    /* ---- audits, orders, feedback ---- */

    on("GET", "/asm-portal/audits", () => {
        const audits = [...A.audits].sort((a: any, b: any) => b.audit_date.localeCompare(a.audit_date));
        return {
            success: true, audits,
            stores: STORES.map(s => ({ store_id: s.id, store_name: s.name, city: s.city, live: live(s), last_audit: audits.find((a: any) => a.store_id === s.id)?.audit_date ?? null })),
        };
    });
    on("GET", "/asm-portal/orders", () => ({ success: true, orders: A.orders }));
    on("GET", "/asm-portal/feedback", ({ q }: any) => {
        const t = today().slice(0, 7);
        const month = /^\d{4}-(0[1-9]|1[0-2])$/.test(q.get("month") ?? "") ? q.get("month") : t;
        const responses = A.feedback.filter((f: any) => f.month === month).map((f: any) => { const s = store(f.store_id); return { ...f, store_name: s.name, city: s.city }; });
        const answered = new Set(responses.map((r: any) => r.store_id));
        return {
            success: true, month, enabled: true, months: [t], responses,
            pending: STORES.filter(s => s.franchise && live(s) && !answered.has(s.id)).map(s => ({ store_id: s.id, store_name: s.name, city: s.city })),
        };
    });

    /* ---- warranties ---- */

    const periodFrom = (q: URLSearchParams) => {
        const id = PERIOD_IDS.includes(q.get("period") as PeriodId) ? (q.get("period") as PeriodId) : "mtd";
        if (q.get("period") === "custom") return customPeriod(String(q.get("from") ?? ""), String(q.get("to") ?? ""), today()) ?? d.fail(400, "Pick a start and end date, up to a year apart and not after today");
        return periodOf(id, today());
    };
    on("GET", "/asm-portal/warranty-stats", ({ q }: any) => {
        const p = periodFrom(q);
        const counts = new Map<string, StoreCount>();
        for (const w of A.warranties) {
            const dd = istDay(Date.parse(w.created_at));
            const k = w.vendor_details_id;
            const c = counts.get(k) ?? { store_id: k, cur: { approved: 0, rejected: 0, pending: 0 }, prev: 0 };
            if (dd >= p.from && dd <= p.to) { if (w.status === "validated") c.cur.approved++; else if (w.status === "rejected") c.cur.rejected++; else c.cur.pending++; }
            else if (dd >= p.prevFrom && dd <= p.prevTo) c.prev++;
            counts.set(k, c);
        }
        const stats = STORES.map(s => {
            const sum = summary(s);
            return { ...storeStat(counts.get(s.id), s.id), store_name: s.name, city: s.city, live: live(s), weekly: sum.weekly, last_warranty: day(sum.last_warranty_at) };
        });
        const trend = last12(today()).map(m => {
            const ws = A.warranties.filter((w: any) => istDay(Date.parse(w.created_at)).startsWith(m));
            return { month: m, approved: ws.filter((w: any) => w.status === "validated").length, rejected: ws.filter((w: any) => w.status === "rejected").length, pending: ws.filter((w: any) => !["validated", "rejected"].includes(w.status)).length };
        });
        const rej = A.warranties.filter((w: any) => { const dd = istDay(Date.parse(w.created_at)); return w.status === "rejected" && dd >= p.from && dd <= p.to; });
        const reasons = [...new Set(rej.map((w: any) => w.rejection_reason || "No reason written"))].map(reason => {
            const hit = rej.filter((w: any) => (w.rejection_reason || "No reason written") === reason);
            return { reason, n: hit.length, stores: new Set(hit.map((w: any) => w.vendor_details_id)).size };
        }).sort((a, b) => b.n - a.n).slice(0, 6);
        return { success: true, period: p, totals: totals(stats), stores: stats, trend, reasons };
    });
    on("GET", "/asm-portal/warranties", ({ q }: any) => {
        let from = q.get("from") ?? "", to = q.get("to") ?? "";
        if (PERIOD_IDS.includes(q.get("period") as PeriodId)) { const p = periodOf(q.get("period") as PeriodId, today()); from = p.from; to = p.to; }
        const text = String(q.get("q") ?? "").trim().toLowerCase();
        const base = A.warranties.filter((w: any) => {
            const dd = istDay(Date.parse(w.created_at));
            return (!q.get("store") || w.vendor_details_id === q.get("store")) && (!from || dd >= from) && (!to || dd <= to)
                && (!text || w.uid.includes(text) || String(w.customer_name).toLowerCase().includes(text) || String(w.registration_number ?? "").replace(/\s/g, "").toLowerCase().includes(text.replace(/\s/g, "")));
        }).sort((a: any, b: any) => b.created_at.localeCompare(a.created_at));
        const counts = { all: base.length, pending: base.filter((w: any) => statusOf(w) === "pending").length, validated: base.filter((w: any) => w.status === "validated").length, rejected: base.filter((w: any) => w.status === "rejected").length };
        const status = ["pending", "validated", "rejected"].includes(q.get("status") ?? "") ? q.get("status")! : null;
        const list = status ? base.filter((w: any) => statusOf(w) === status) : base;
        const page = Math.max(1, Number(q.get("page")) || 1);
        const reasons = [...new Set(base.filter((w: any) => w.status === "rejected").map((w: any) => w.rejection_reason || "No reason written"))]
            .map(reason => ({ reason, n: base.filter((w: any) => w.status === "rejected" && (w.rejection_reason || "No reason written") === reason).length })).sort((a, b) => b.n - a.n).slice(0, 5);
        const mask = (v: string) => { const dg = String(v ?? "").replace(/\D/g, "").slice(-10); return dg.length >= 6 ? `${dg.slice(0, 2)}xxxxx${dg.slice(-3)}` : ""; };
        return {
            success: true, page, pages: Math.max(1, Math.ceil(list.length / 50)), counts, reasons,
            warranties: list.slice((page - 1) * 50, page * 50).map((w: any) => {
                const s = STORES.find(x => x.id === w.vendor_details_id)!;
                return {
                    uid: w.uid, status: statusOf(w), rejection_reason: w.rejection_reason ?? null, registered: day(w.created_at), decided: day(w.validated_at ?? w.rejected_at),
                    purchase_date: w.purchase_date, warranty_type: w.warranty_type, product: w.product_details?.productName || w.product_details?.product || w.product_type,
                    customer: w.customer_name, phone: mask(w.customer_phone), car: [w.car_make, w.car_model, w.car_year].filter(Boolean).join(" ") || null,
                    registration_number: w.registration_number ?? null, fitted_by: w.product_details?.manpowerName ?? w.manpower_name_from_db ?? null,
                    store_id: s.id, store_name: s.name, city: s.city,
                };
            }),
        };
    });
    on("GET", "/asm-portal/old-warranties", ({ q }: any) => {
        const term = String(q.get("q") ?? "").trim().toLowerCase();
        const year = /^\d{4}$/.test(q.get("year") ?? "") ? q.get("year") : null;
        const cover = ["covered", "over", "not_recorded"].includes(q.get("cover") ?? "") ? q.get("cover") : null;
        const page = Math.max(1, Number(q.get("page")) || 1);
        const scope = A.old.filter((o: any) => !q.get("store") || o.store_id === q.get("store"));
        const hits = scope.filter((o: any) => (!year || o.purchase_date.startsWith(year)) && (!cover || coverOf(o) === cover)
            && (!term || o.uid.includes(term) || o.customer_name.toLowerCase().includes(term) || o.product_name.toLowerCase().includes(term) || (term.replace(/\D/g, "").length >= 4 && o.customer_mobile.includes(term.replace(/\D/g, "")))));
        const years = new Map<number, number>();
        const counts = { covered: 0, over: 0, not_recorded: 0 } as Record<string, number>;
        for (const o of scope) { const y = Number(o.purchase_date.slice(0, 4)); years.set(y, (years.get(y) ?? 0) + 1); counts[coverOf(o)]++; }
        const byStore = STORES.map(s => {
            const mine = A.old.filter((o: any) => o.store_id === s.id);
            if (!mine.length) return null;
            const dates = mine.map((o: any) => o.purchase_date).sort();
            const c = (k: string) => mine.filter((o: any) => coverOf(o) === k).length;
            return { store_id: s.id, n: mine.length, covered: c("covered"), over: c("over"), not_recorded: c("not_recorded"), first: dates[0], last: dates[dates.length - 1], store_name: s.name, city: s.city };
        }).filter(Boolean).sort((a: any, b: any) => b.n - a.n);
        return {
            success: true, total: scope.length, found: hits.length, page, pages: Math.max(1, Math.ceil(hits.length / 50)),
            years: [...years].sort((a, b) => a[0] - b[0]).map(([y, n]) => ({ year: y, n })), cover: counts, brands: { AF: scope.length, AC: 0 }, stores: byStore,
            warranties: hits.slice((page - 1) * 50, page * 50).map((o: any) => ({ ...oldCard(o, warrantyCard), store_id: o.store_id, store_name: store(o.store_id).name, brand: "AF", old: true, purchase_date: o.purchase_date })),
        };
    });

    /* ---- warranty claims: the list, and raising one for a store ---- */

    on("GET", "/asm-portal/claims", () => ({ success: true, live: true, claims: [...A.claims].sort((a: any, b: any) => b.id - a.id) }));
    const raiseStore = (id: unknown) => {
        const s = STORES.find(x => x.id === String(id ?? ""));
        if (!s || !s.franchise || !live(s)) d.fail(404, "Choose one of your stores");
        return s!;
    };
    on("GET", "/asm-portal/claims/raise/stores", () => ({
        success: true, stores: STORES.filter(s => s.franchise && live(s)).map(s => ({ id: s.id, store_name: s.name, city: s.city, brand: s.brands })),
    }));
    on("GET", "/asm-portal/claims/raise/warranties", ({ q }: any) => {
        const s = raiseStore(q.get("store"));
        const own = A.warranties.filter((w: any) => w.vendor_details_id === s.id && w.status === "validated").map(warrantyCard);
        const olds = q.get("all") === "1" ? A.old.filter((o: any) => o.store_id === s.id).map((o: any) => oldCard(o, warrantyCard)) : [];
        return { success: true, warranties: [...own, ...olds] };
    });
    on("GET", "/asm-portal/claims/raise/search", ({ q }: any) => {
        const term = String(q.get("q") ?? "").trim().toLowerCase();
        if (term.length < 4) d.fail(400, "Enter the phone number, UID or car number");
        const s = raiseStore(q.get("store"));
        const digits = term.replace(/\D/g, "");
        const hits = A.warranties.filter((w: any) => w.status === "validated" && (w.uid.includes(term) || (digits.length >= 4 && String(w.customer_phone).includes(digits))
            || String(w.registration_number ?? "").replace(/\s/g, "").toLowerCase().includes(term.replace(/\s/g, ""))));
        const olds = A.old.filter((o: any) => o.store_id === s.id && (o.uid.includes(term) || (digits.length >= 4 && o.customer_mobile.includes(digits))));
        return { success: true, warranties: [...hits.slice(0, 20).map(warrantyCard), ...olds.map((o: any) => oldCard(o, warrantyCard))] };
    });
    on("POST", "/asm-portal/claims/raise", ({ body, form }: any) => {
        const s = raiseStore(body.store_id);
        const type = ["warranty", "chargeable", "unregistered"].includes(body.request_type) ? body.request_type : "warranty";
        if (PAUSED_REQUEST_TYPES.includes(type)) d.fail(400, "Only warranty claims can be raised for now");
        if (type !== "unregistered" && !body.warranty_uid) d.fail(400, "Pick the customer's warranty");
        if (!body.problem) d.fail(400, "Pick the problem");
        if (type === "chargeable" && body.customer_agreed !== "yes") d.fail(400, "Tick that the customer has agreed to pay");
        if (type === "unregistered" && !d.fileUrls(form, k => k === "bill").length) d.fail(400, "Add the photo of the bill / invoice");
        if (!d.fileUrls(form, k => k === "media").length) d.fail(400, "Add at least one photo of the problem");
        const w = A.warranties.find((x: any) => x.uid === body.warranty_uid);
        const id = 9407 + A.claims.filter((c: any) => c.id >= 9407).length;
        const c = {
            id, claim_no: `WC-${String(id).padStart(4, "0")}`, kind: body.problem === "fitment_alteration" ? "alteration" : "warranty", request_type: type, raised_via: "asm",
            status: "verify", status_text: STATUS_TEXT.verify, problem: body.problem, problem_text: PROBLEMS[body.problem]?.label ?? body.problem, waiting_on: "the store",
            created_at: iso(d.now()), store_id: s.id, store_name: s.name,
            vehicle: { make: body.car_make || w?.car_make || null, model: body.car_model || w?.car_model || null },
        };
        A.claims.unshift(c);
        return { success: true, claim: c, message: "In the live portal the store verifies it next, and the store and the customer are told." };
    });

    /* ---- franchise enquiries ---- */

    const enquiryOf = (id: string) => A.enquiries.find((e: any) => e.id === id) ?? d.fail(404, "Enquiry not found");
    const listed = (e: any) => { const { application: _a, assessment: _s, history: _h, filled_by_name: _f, form_sent_by: _b, form_link: _l, ...rest } = e; return rest; };
    const log = (e: any, what: string, extra: any = {}) => { e.history.push({ at: iso(d.now()), what, by: ASM_NAME(), ...extra }); e.updated_at = iso(d.now()); };
    on("GET", "/asm-portal/franchise-enquiries", () => ({ success: true, enquiries: A.enquiries.map(listed) }));
    on("GET", "/asm-portal/franchise-enquiries/:id", ({ p }: any) => ({ success: true, enquiry: enquiryOf(p[0]) }));
    on("POST", "/asm-portal/franchise-enquiries", ({ body }: any) => {
        const mobile = String(body.mobile ?? "").replace(/\D/g, "").slice(-10);
        if (!String(body.name ?? "").trim()) d.fail(400, "Enter the name");
        if (mobile.length !== 10) d.fail(400, "Enter the 10-digit WhatsApp number");
        if (!body.state) d.fail(400, "Pick the state");
        if (!String(body.city ?? "").trim()) d.fail(400, "Enter the city");
        if (A.enquiries.some((e: any) => e.mobile === mobile)) d.fail(400, "An enquiry from this number is already there.");
        const id = String(52 + A.enquiries.filter((e: any) => Number(e.id) >= 52).length);
        const e = {
            id, enquiry_no: `FE-TR-${id}`, source: "manual", name: String(body.name).trim(), mobile, email: body.email || null, city: String(body.city).trim(), state: body.state, pincode: body.pincode || null, location: `${String(body.city).trim()}, ${body.state}`,
            store_name: body.store_name || null, store_area: body.store_area || null, category: body.category || null, site_status: null, received_at: iso(d.now()),
            asm_id: "tr-asm", asm_name: ASM_NAME(), asm_by: "Added by the ASM", admin_only: false, status: "new", applied_brand: null, filled_by: null, filled_at: null,
            form_sent_at: null, updated_at: iso(d.now()), application: null, assessment: null, history: [] as any[], filled_by_name: null, form_sent_by: null, form_link: null,
        };
        log(e, "Added by hand");
        A.enquiries.unshift(e);
        return { success: true, enquiry: e };
    });
    on("PUT", "/asm-portal/franchise-enquiries/:id", ({ p, body }: any) => {
        const e = enquiryOf(p[0]);
        if (["approved", "closed"].includes(body.status) && body.status !== e.status && !String(body.note ?? "").trim()) d.fail(400, `Add a note saying why it is ${body.status}`);
        if (body.status) { log(e, "Status changed", { from: e.status, to: body.status }); e.status = body.status; }
        if (String(body.note ?? "").trim()) log(e, "Note", { note: String(body.note).trim() });
        return { success: true, enquiry: e };
    });
    on("POST", "/asm-portal/franchise-enquiries/:id/link", ({ p }: any) => {
        const e = enquiryOf(p[0]);
        e.form_link = `${window.location.origin}/franchise-application/training-${e.id}`;
        return { success: true, link: e.form_link };
    });
    on("POST", "/asm-portal/franchise-enquiries/:id/send-form", ({ p }: any) => {
        const e = enquiryOf(p[0]);
        e.form_sent_at = iso(d.now()); e.form_sent_by = ASM_NAME();
        if (["new", "contacted"].includes(e.status)) e.status = "form_sent";
        log(e, "Form sent on WhatsApp (training: nothing was sent)");
        return { success: true, enquiry: e, message: "In the live portal the applicant gets the form on WhatsApp." };
    });
    on("POST", "/asm-portal/franchise-enquiries/:id/form", ({ p, body, form }: any) => {
        const e = enquiryOf(p[0]);
        const app = JSON.parse(body.application || "{}");
        if (!String(app.client_name ?? "").trim() || !String(app.store_name ?? "").trim()) d.fail(400, "Fill the applicant's and the store's name");
        e.application = { ...app, store_images: [...(app.keep_store_images ?? []), ...d.fileUrls(form, k => k === "store_images")] };
        if (body.assessment) e.assessment = JSON.parse(body.assessment);
        e.filled_by = "asm"; e.filled_at = iso(d.now()); e.filled_by_name = ASM_NAME(); e.applied_brand = app.brand || null; e.store_name = app.store_name;
        if (["new", "contacted", "form_sent"].includes(e.status)) e.status = "form_filled";
        log(e, "Application filled by the ASM");
        return { success: true, enquiry: e };
    });
    on("PUT", "/asm-portal/franchise-enquiries/:id/assessment", ({ p, body }: any) => {
        const e = enquiryOf(p[0]);
        e.assessment = { ...body };
        log(e, "Assessment saved");
        return { success: true, enquiry: e };
    });

    /* ---- expenses ---- */

    const budgetOf = (key: string | null) => {
        const current = quarterOf(today());
        const quarter = (key && parseQuarter(key)) || current;
        if (quarter.start > current.start) d.fail(400, "That quarter has not started");
        const claims = A.expenses.map((c: any) => ({ id: c.id, type: c.type, status: c.status, start_date: c.start_date, total_amount: c.total_amount, approved_amount: c.approved_amount }));
        return {
            success: true, budget: summariseBudget({ total: 60000, local_monthly: 5000 }, claims as any, quarter, today()),
            previous: shiftQuarter(quarter, -1).key, next: quarter.key === current.key ? null : shiftQuarter(quarter, 1).key,
        };
    };
    on("GET", "/asm-portal/expenses", () => ({ success: true, claims: A.expenses }));
    on("GET", "/asm-portal/expenses/budget", ({ q }: any) => budgetOf(q.get("quarter")));
    on("POST", "/asm-portal/expenses", ({ body, form }: any) => {
        const c = JSON.parse(body.claim || "{}");
        if (!c.startDate || !c.fromCity || !c.toCity) d.fail(400, "Fill the dates and the places");
        const amt = (v: unknown) => Math.max(0, Number(v) || 0);
        const others = (c.others ?? []).filter((o: any) => amt(o.amount) > 0);
        const items = [
            ...(amt(c.onwardAmount) ? [{ kind: "onward", from_place: c.fromCity, to_place: c.toCity, description: null, amount: amt(c.onwardAmount) }] : []),
            ...(!c.oneWay && amt(c.returnAmount) ? [{ kind: "return", from_place: c.toCity, to_place: c.fromCity, description: null, amount: amt(c.returnAmount) }] : []),
            ...(c.hotelStay && amt(c.hotelAmount) ? [{ kind: "hotel", from_place: null, to_place: null, description: `${c.hotelNights || 1} night(s)`, amount: amt(c.hotelAmount) }] : []),
            ...others.map((o: any) => ({ kind: "other", from_place: null, to_place: null, description: String(o.description ?? "").trim() || "Other", amount: amt(o.amount) })),
        ];
        const bills = d.fileUrls(form, k => k !== "claim");
        const i = A.expenses.length + 1;
        const total = items.reduce((t: number, x: any) => t + x.amount, 0);
        A.expenses.unshift({
            id: `tr-exp-${i}`, claim_number: `EXP-TR-${100 + i}`, type: "tour", status: "submitted", start_date: c.startDate, end_date: c.endDate || c.startDate,
            from_place: c.fromCity, to_place: c.toCity, travel_mode: c.travelMode ?? null, tickets_by: c.ticketsBy ?? null, one_way: Boolean(c.oneWay), hotel_stay: Boolean(c.hotelStay),
            hotel_nights: c.hotelStay ? Number(c.hotelNights) || null : null, hotel_persons: c.hotelStay ? Number(c.hotelPersons) || null : null, total_amount: total, approved_amount: null,
            remarks: c.remarks || null, review_note: null, reviewed_by_name: null, reviewed_at: null, created_at: iso(d.now()),
            items: items.map((x: any, k: number) => ({ id: `tr-ei-${i}-${k}`, approved_amount: null, attachment_url: bills[k] ?? null, ...x })),
        });
        return { success: true, message: "In the live portal HR reviews it." };
    });
}

/** The ASM signed in to the training portal (role asm, so the ASM screens open). */
export const asmUser = { id: "training-asm", email: "asm@training.example.com", name: "Practice ASM", role: "asm", phoneNumber: "9800000099", isValidated: true, isActive: true };

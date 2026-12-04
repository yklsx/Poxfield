import Database from "better-sqlite3";
import path from "node:path";
import { z } from "zod";
import type { ResolvedCard } from "@/modules/deck-management/deck-card-contracts";

const imageUrl = z.string().url().refine((value) => ["cards.scryfall.io", "c1.scryfall.com"].includes(new URL(value).hostname));
const images = z.object({ normal: imageUrl, small: imageUrl, art_crop: imageUrl.optional() });
const rawPrinting = z.object({
  id: z.string().min(1), oracle_id: z.string().min(1), name: z.string(), set: z.string().min(1), set_name: z.string(), collector_number: z.string(), rarity: z.string(), artist: z.string().optional(),
  colors: z.array(z.string()).optional(), image_uris: images.optional(), legalities: z.object({commander: z.string()}),
  card_faces: z.array(z.object({ colors: z.array(z.string()).optional(), image_uris: images.optional() })).optional(),
});
const cachedPrinting = z.object({ schemaVersion: z.literal("CardPrinting@1"), oracleId: z.string(), printing: z.object({id:z.string(),setCode:z.string(),setName:z.string(),collectorNumber:z.string(),rarity:z.string(),artist:z.string().nullable(),fetchedAt:z.string()}), image_normal:imageUrl, image_small:imageUrl, image_art_crop:imageUrl.nullable(), colors:z.array(z.string()), legal_commander:z.boolean() });
type Printing = z.infer<typeof cachedPrinting>;
export type PrintingRequest = { key: string; oracleId: string; identifier: {id?:string;name?:string;set?:string;collector_number?:string} };
export type PrintingRepository = { get: (key:string) => unknown; put: (key:string, value:Printing) => void };

let database: Database.Database | undefined;
export function printingRepository(): PrintingRepository {
  database ??= new Database(path.join(process.cwd(), "data", "card-printings.sqlite"));
  database.exec("CREATE TABLE IF NOT EXISTS printings (cache_key TEXT PRIMARY KEY, payload TEXT NOT NULL)");
  const db = database;
  return { get: (key) => { const row = db.prepare("SELECT payload FROM printings WHERE cache_key = ?").get(key) as {payload:string} | undefined; return row ? JSON.parse(row.payload) : undefined; }, put: (key,value) => { db.prepare("INSERT OR REPLACE INTO printings (cache_key,payload) VALUES (?,?)").run(key,JSON.stringify(value)); } };
}

/** Validated metadata only; no image bytes are fetched, proxied or persisted. */
export async function loadCardPrintings(requests: PrintingRequest[], repository: PrintingRepository, fetcher: typeof fetch = fetch): Promise<Printing[]> {
  const now = Date.now(), found = new Map<string, Printing>();
  const needed = requests.filter((request) => {
    const raw = repository.get(`v1:${request.key}`);
    if (raw === undefined) return true;
    const cached = cachedPrinting.parse(raw);
    const identifier=request.identifier;
    if (cached.oracleId !== request.oracleId || (identifier.id&&cached.printing.id!==identifier.id) || (identifier.set&&cached.printing.setCode.toLowerCase()!==identifier.set.toLowerCase()) || (identifier.collector_number&&cached.printing.collectorNumber!==identifier.collector_number)) throw new Error(`Cached printing identity does not match ${request.key}. Rebuild the metadata cache.`);
    const age = now - Date.parse(cached.printing.fetchedAt);
    if (!Number.isFinite(age) || age < 0 || age >= 86_400_000) return true;
    found.set(request.key, cached); return false;
  });
  for (let offset = 0; offset < needed.length; offset += 75) {
    const batch = needed.slice(offset,offset+75);
    const identifiers=[...new Map(batch.map((request)=>[JSON.stringify(request.identifier),request.identifier])).values()];
    const response = await fetcher("https://api.scryfall.com/cards/collection", {method:"POST",headers:{"Content-Type":"application/json",Accept:"application/json","User-Agent":"pox/0.1 (local Commander deck manager)"},body:JSON.stringify({identifiers}),signal:AbortSignal.timeout(30_000)});
    if (!response.ok) throw new Error(`Printing lookup failed (${response.status}). Resolve cards again to start a new request.`);
    const payload = z.object({data:z.array(rawPrinting),not_found:z.array(z.unknown()).optional()}).parse(await response.json());
    if (payload.not_found?.length) throw new Error("A requested printing could not be found. Check its set and collector number.");
    const unique=new Map<string,z.infer<typeof rawPrinting>>();
    for(const card of payload.data){const previous=unique.get(card.id);if(previous&&JSON.stringify(previous)!==JSON.stringify(card))throw new Error("Conflicting records returned for the same printing identity.");unique.set(card.id,card);}
    const used=new Set<string>();
    const validated = batch.map((request) => {
      const identifier = request.identifier;
      const candidates = [...unique.values()].filter((card) => card.oracle_id === request.oracleId && (!identifier.id || card.id === identifier.id) && (!identifier.set || card.set.toLowerCase() === identifier.set.toLowerCase()) && (!identifier.collector_number || card.collector_number === identifier.collector_number));
      if (candidates.length !== 1) throw new Error("The returned printing identity does not match the requested card and edition.");
      const raw = candidates[0], face = raw.card_faces?.[0], image = raw.image_uris ?? face?.image_uris;
      used.add(raw.id);
      if (!image) throw new Error("The selected printing has no supported Scryfall image.");
      return {request, value:cachedPrinting.parse({schemaVersion:"CardPrinting@1",oracleId:request.oracleId,printing:{id:raw.id,setCode:raw.set,setName:raw.set_name,collectorNumber:raw.collector_number,rarity:raw.rarity,artist:raw.artist??null,fetchedAt:new Date(now).toISOString()},image_normal:image.normal,image_small:image.small,image_art_crop:image.art_crop??null,colors:raw.colors??face?.colors??[],legal_commander:raw.legalities.commander==="legal"})};
    });
    if(used.size!==unique.size)throw new Error("Printing response contains an unrequested identity.");
    for (const {request,value} of validated) { repository.put(`v1:${request.key}`,value); found.set(request.key,value); }
  }
  return requests.map((request)=>found.get(request.key)!);
}

export function applyPrinting(card: ResolvedCard, printing: Printing): ResolvedCard {
  return {...card,printing:printing.printing,image_normal:printing.image_normal,image_small:printing.image_small,image_art_crop:printing.image_art_crop,colors:printing.colors,legal_commander:printing.legal_commander};
}

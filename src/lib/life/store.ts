import "server-only";

import { unstable_cache } from "next/cache";
import type { LifeMoment } from "@/types/life";
import seedMoments from "../../../content/life/moments.json";
import { getR2Json, putR2Object } from "@/lib/r2-storage";

/** Life at Capital M persistence backed by the BLOB_BUCKET R2 binding. */

const LIFE_KEY = "_db/life-moments.json";

function seedLife(): LifeMoment[] {
  return JSON.parse(JSON.stringify(seedMoments)) as LifeMoment[];
}

// Serialize writes within this isolate to avoid lost updates.
let writeQueue: Promise<unknown> = Promise.resolve();

/** Returns null when the object does not exist yet; invalid JSON throws. */
async function readFromBucket(): Promise<LifeMoment[] | null> {
  const parsed = await getR2Json<unknown>(LIFE_KEY);
  if (parsed === null) return null;
  if (!Array.isArray(parsed)) throw new Error(`R2 object ${LIFE_KEY} is not a JSON array`);
  return parsed as LifeMoment[];
}

async function readRawOrSeed(): Promise<LifeMoment[]> {
  try {
    const stored = await readFromBucket();
    if (stored !== null) return stored;
  } catch (err) {
    console.warn("[life/store] Could not read from R2, using bundled seed:", err);
  }
  return seedLife();
}

async function writeRaw(moments: LifeMoment[]): Promise<void> {
  const serialized = JSON.stringify(moments, null, 2) + "\n";
  await putR2Object(LIFE_KEY, serialized, "application/json");
}

const readCachedLifeMoments = unstable_cache(
  async (): Promise<LifeMoment[]> => readRawOrSeed(),
  ["r2-life-moments"],
  { revalidate: 86400, tags: ["life-moments", "gallery-blobs"] }
);

export async function readAllLifeMoments(): Promise<LifeMoment[]> {
  return readCachedLifeMoments();
}

export function mutateLifeMoments<T>(
  mutator: (moments: LifeMoment[]) => { moments: LifeMoment[]; result: T } | Promise<{ moments: LifeMoment[]; result: T }>,
): Promise<T> {
  const run = writeQueue.then(async () => {
    const current = (await readFromBucket()) ?? seedLife();
    const { moments, result } = await mutator(current);
    await writeRaw(moments);
    return result;
  });
  writeQueue = run.catch(() => undefined);
  return run;
}

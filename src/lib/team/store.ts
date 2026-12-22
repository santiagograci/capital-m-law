import "server-only";

import { unstable_cache } from "next/cache";
import type { AttorneyBio } from "@/types/team";
import seedMembers from "../../../content/team/members.json";
import { getR2Json, putR2Object } from "@/lib/r2-storage";

/** Team Member persistence backed by the BLOB_BUCKET R2 binding. */

const TEAM_KEY = "_db/team-members.json";

function seedTeam(): AttorneyBio[] {
  return JSON.parse(JSON.stringify(seedMembers)) as AttorneyBio[];
}

// Serialize writes within this isolate to avoid lost updates.
let writeQueue: Promise<unknown> = Promise.resolve();

/** Returns null when the object does not exist yet; invalid JSON throws. */
async function readFromBucket(): Promise<AttorneyBio[] | null> {
  const parsed = await getR2Json<unknown>(TEAM_KEY);
  if (parsed === null) return null;
  if (!Array.isArray(parsed)) throw new Error(`R2 object ${TEAM_KEY} is not a JSON array`);
  return parsed as AttorneyBio[];
}

async function readRawOrSeed(): Promise<AttorneyBio[]> {
  try {
    const stored = await readFromBucket();
    if (stored !== null) return stored;
  } catch (err) {
    console.warn("[team/store] Could not read from R2, using bundled seed:", err);
  }
  return seedTeam();
}

async function writeRaw(members: AttorneyBio[]): Promise<void> {
  const serialized = JSON.stringify(members, null, 2) + "\n";
  await putR2Object(TEAM_KEY, serialized, "application/json");
}

const readCachedTeamMembers = unstable_cache(
  async (): Promise<AttorneyBio[]> => readRawOrSeed(),
  ["r2-team-members"],
  { revalidate: 86400, tags: ["team-members"] }
);

export async function readAllTeamMembers(): Promise<AttorneyBio[]> {
  return readCachedTeamMembers();
}

export function mutateTeamMembers<T>(
  mutator: (members: AttorneyBio[]) => { members: AttorneyBio[]; result: T } | Promise<{ members: AttorneyBio[]; result: T }>,
): Promise<T> {
  const run = writeQueue.then(async () => {
    const current = (await readFromBucket()) ?? seedTeam();
    const { members, result } = await mutator(current);
    await writeRaw(members);
    return result;
  });
  writeQueue = run.catch(() => undefined);
  return run;
}

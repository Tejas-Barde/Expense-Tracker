import { getJSON, mutateJSON } from "./prefs";
import type { SavingsSettings } from "../savings";

const KEY = "savings";
/**
 * Opening balance and start month. If nothing has been saved yet, tracking starts this month and that is remembered,
 * so the starting point does not creep forward every month.
 */
export async function getSavingsSettings(currentMonth: string): Promise<SavingsSettings> {
  const stored = await getJSON<Partial<SavingsSettings> | null>(KEY, null);
  if (stored && typeof stored.startMonth === "string") return { opening: Number(stored.opening) || 0, startMonth: stored.startMonth };
  const fresh: SavingsSettings = { opening: 0, startMonth: currentMonth };
  await mutateJSON<Partial<SavingsSettings> | null>(KEY, (current) => current?.startMonth ? current : fresh, null);
  return fresh;
}
export async function saveSavingsSettings(settings: SavingsSettings) {
  if (!Number.isFinite(settings.opening)) throw new Error("Enter a valid opening balance.");
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(settings.startMonth)) throw new Error("Choose a valid start month.");
  await mutateJSON<SavingsSettings | null>(KEY, () => settings, null);
}

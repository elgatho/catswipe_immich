// Czy zasób nadal wolno wyrzucić do kosza – na podstawie świeżego GET /assets/:id.
import type { Refusal } from '../../../shared/api.js';
import { AppError } from '../errors.js';
import type { AssetInfo, ImmichClient } from './client.js';

/** null = Immich nie zna zasobu albo nie daje do niego dostępu; inne błędy (sieć, 5xx) rzuca. */
export async function assetInfo(immich: ImmichClient, token: string, id: string): Promise<AssetInfo | null> {
  try {
    return await immich.getAsset(token, id);
  } catch (err) {
    if (err instanceof AppError && [400, 403, 404].includes(err.upstreamStatus ?? 0)) return null;
    throw err;
  }
}

/**
 * Powód odmowy usunięcia albo null. Brak pola w odpowiedzi też jest odmową (poza „ulubionym” widzianym).
 * `favoriteSeen` = karta, o której zdecydowano, miała serduszko (talia z ulubionymi).
 * `ownTrash` = zasób może leżeć w koszu przez nas (żądanie już wyszło).
 */
export function refusalOf(info: AssetInfo | null, userId: string, favoriteSeen: boolean, ownTrash = false): Refusal | null {
  if (!info) return 'gone';
  if (info.ownerId !== userId) return 'foreign';
  if (info.isTrashed !== false && !ownTrash) return 'trashed';
  if (info.visibility === 'archive') return 'archived';
  if (info.visibility !== 'timeline') return 'hidden';
  if (info.isFavorite !== false && !favoriteSeen) return 'favorite';
  return null;
}

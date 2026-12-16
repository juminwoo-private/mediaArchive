import type { SessionUser } from "@/lib/api-auth";
import { visibleMediaWhere } from "@/lib/media-visibility";

export function lookbookMediaWhere(user: SessionUser | null, personId?: string) {
  return { AND: [visibleMediaWhere(user), { type: "VIDEO", personId }] };
}

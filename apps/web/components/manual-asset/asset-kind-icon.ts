import {
  Bitcoin,
  Car,
  Gem,
  House,
  type LucideIcon,
  Package,
} from "lucide-react";

import type { ManualAsset } from "@/lib/api/manual-asset/types";

export const ASSET_KIND_ICON: Record<ManualAsset["kind"], LucideIcon> = {
  crypto_wallet: Bitcoin,
  other: Package,
  property: House,
  valuable: Gem,
  vehicle: Car,
};

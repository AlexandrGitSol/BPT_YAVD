import {
  BedDouble, BrickWall, Building2, Clapperboard, Coffee, Factory,
  Hammer, House, ShoppingBag, Store, Trees, UtensilsCrossed,
  Wrench, Zap, type LucideIcon,
} from "lucide-react";

const glyphs: Record<string, LucideIcon> = {
  PARK: Trees,
  HOUSE: House,
  WORKSHOP: Wrench,
  STORE: Store,
  CAFE: Coffee,
  BAKERY: UtensilsCrossed,
  CINEMA: Clapperboard,
  HOTEL: BedDouble,
  BUSINESS_CENTER: Building2,
  SAWMILL: Hammer,
  BRICK_PLANT: BrickWall,
  GLASS_PLANT: Factory,
  FOOD_PLANT: Factory,
  POWER_PLANT: Zap,
  METAL_PLANT: Factory,
};

const illustratedBuildings = new Set([
  "PARK", "HOUSE", "WORKSHOP", "STORE", "CAFE", "BAKERY", "CINEMA", "HOTEL",
  "BUSINESS_CENTER", "SAWMILL", "BRICK_PLANT", "GLASS_PLANT", "FOOD_PLANT",
  "POWER_PLANT", "METAL_PLANT",
]);

export function BuildingArtwork({ code, label, className = "", iconSize = 40 }: { code: string; label: string; className?: string; iconSize?: number }) {
  if (illustratedBuildings.has(code)) {
    return <img src={`/buildings/${code.toLowerCase()}.png`} alt={label} className={className} loading="lazy" decoding="async" />;
  }
  return <span className={className} role="img" aria-label={label}><BuildingGlyph code={code} size={iconSize} /></span>;
}

export function BuildingGlyph({ code, size = 28, className = "" }: { code: string; size?: number; className?: string }) {
  const Icon = glyphs[code] ?? ShoppingBag;
  return <Icon size={size} strokeWidth={1.9} className={className} aria-hidden="true" />;
}

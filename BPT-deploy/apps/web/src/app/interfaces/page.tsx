import Link from "next/link";
import { ArrowRight, Building2, FlaskConical, HeartPulse, Landmark, WalletCards } from "lucide-react";

const previews = [
  { href: "/interfaces/player", label: "Игрок", icon: Building2 },
  { href: "/interfaces/atm", label: "Банкомат", icon: WalletCards },
  { href: "/interfaces/bank", label: "Банк", icon: Landmark },
  { href: "/interfaces/construction", label: "Строительство", icon: Building2 },
  { href: "/interfaces/patents", label: "Наука", icon: FlaskConical },
  { href: "/interfaces/medicine", label: "Медицина", icon: HeartPulse },
  { href: "/interfaces/mayor", label: "Мэр", icon: Landmark },
];

export default function InterfacesPage() {
  return <main className="mx-auto min-h-svh max-w-[640px] bg-white px-5 py-8 text-[#071632]">
    <h1 className="text-2xl font-bold">Тестовые интерфейсы</h1>
    <nav className="mt-6 divide-y divide-[#edf7f5] border-y border-[#edf7f5]" aria-label="Тестовые интерфейсы">
      {previews.map(({ href, label, icon: Icon }) => <Link key={href} href={href} className="flex min-h-14 items-center gap-3 py-3 text-[15px] font-semibold hover:text-[#40a89c]"><Icon size={20} className="text-[#40a89c]" /><span className="flex-1">{label}</span><ArrowRight size={18} /></Link>)}
    </nav>
  </main>;
}

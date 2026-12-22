import React from 'react';
import { Briefcase, GraduationCap, Globe, Hourglass, Image as ImageIcon, PenLine, ShoppingBag, Stethoscope, Users, Utensils } from 'lucide-react';

const ICONS: Record<string, React.ComponentType<{ className?: string; strokeWidth?: number }>> = {
  business: Briefcase,
  blog: PenLine,
  portfolio: ImageIcon,
  store: ShoppingBag,
  agency: Users,
  restaurant: Utensils,
  healthcare: Stethoscope,
  education: GraduationCap,
  coming_soon: Hourglass,
};

/** A small picture for each kind of site on the "What kind of site are you building?" step. */
export function CategoryIcon({ id }: { id: string }) {
  const Icon = ICONS[id] ?? Globe;
  return <Icon className="h-5 w-5" strokeWidth={1.9} />;
}

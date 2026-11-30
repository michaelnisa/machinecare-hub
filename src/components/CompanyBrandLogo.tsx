import React from "react";
import { cn } from "@/lib/utils";

export const LOGISTIXWARE_DEFAULT_LOGO =
  "https://hvihfqlzwblsytdvkanz.supabase.co/storage/v1/object/public/org-logos/df6b0c4b-e56b-4694-838a-0381eb480043/logo/logo.png";

interface CompanyBrandLogoProps {
  logoUrl?: string | null;
  companyName?: string | null;
  className?: string;
  size?: "sm" | "md" | "lg";
}

export function CompanyBrandLogo({
  logoUrl,
  companyName,
  className,
}: CompanyBrandLogoProps) {
  const [imgError, setImgError] = React.useState(false);

  // If company name indicates Logistixware or no logo specified, resolve the uploaded brand logo
  const isLogistix = !companyName || companyName.toLowerCase().includes("logistix");
  const effectiveLogo = logoUrl || (isLogistix ? LOGISTIXWARE_DEFAULT_LOGO : null);

  if (effectiveLogo && !imgError) {
    return (
      <div className={cn("relative overflow-hidden bg-white flex items-center justify-center p-0.5 rounded-xl shadow-xs shrink-0 border border-border/60", className)}>
        <img
          src={effectiveLogo}
          alt={companyName || "Company Logo"}
          onError={() => setImgError(true)}
          className="w-full h-full object-contain"
        />
      </div>
    );
  }

  const id = React.useId().replace(/:/g, "");
  const gradId = `compLogoGrad_${id}`;
  const accentGradId = `compAccentGrad_${id}`;

  // Modern crisp transport and corporate fleet brand logo
  return (
    <svg
      viewBox="0 0 48 48"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={cn("w-full h-full shrink-0", className)}
    >
      <defs>
        <linearGradient id={gradId} x1="0" y1="0" x2="48" y2="48" gradientUnits="userSpaceOnUse">
          <stop stopColor="hsl(142 72% 32%)" />
          <stop offset="1" stopColor="hsl(142 76% 20%)" />
        </linearGradient>
        <linearGradient id={accentGradId} x1="12" y1="12" x2="36" y2="36" gradientUnits="userSpaceOnUse">
          <stop stopColor="#ffffff" />
          <stop offset="1" stopColor="#bbf7d0" />
        </linearGradient>
      </defs>

      {/* Rounded brand container */}
      <rect width="48" height="48" rx="12" fill={`url(#${gradId})`} />
      <rect x="1" y="1" width="46" height="46" rx="11" stroke="white" strokeOpacity="0.18" strokeWidth="1.5" />

      {/* Stylized Modern Transport & Fleet Emblem */}
      <path
        d="M14 26L24 14L34 26H28V34H20V26H14Z"
        fill={`url(#${accentGradId})`}
        fillRule="evenodd"
        clipRule="evenodd"
      />
      <circle cx="24" cy="24" r="2.8" fill="hsl(142 72% 32%)" />
      <path
        d="M17 33L24 24L31 33"
        stroke={`url(#${accentGradId})`}
        strokeWidth="2.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

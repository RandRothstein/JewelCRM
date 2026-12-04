import type { Role } from "@prisma/client";

export const ROLE_NAV: Record<Role, string[]> = {
  OWNER: ["/dashboard", "/reports", "/customers", "/targets", "/loyalty", "/feedback", "/settings"],
  MANAGER: ["/dashboard", "/showroom", "/shifts", "/stock-check", "/sales", "/catalog", "/bookings", "/customers", "/targets", "/feedback", "/reports", "/settings"],
  GREETER: ["/dashboard", "/showroom", "/bookings", "/settings"],
  SALES_CRO: ["/dashboard", "/showroom", "/sales", "/holds", "/bookings", "/catalog", "/loyalty", "/targets", "/customers", "/settings"],
  MARKETING_CRO: ["/dashboard", "/campaigns", "/customers", "/catalog", "/reports", "/settings"],
  SUPPORT: ["/dashboard", "/showroom", "/customers", "/catalog", "/sales", "/campaigns", "/stock-check", "/shifts", "/targets", "/holds", "/bookings", "/loyalty", "/feedback", "/reports", "/settings"],
};

export const ROLE_LABELS: Record<Role, string> = {
  OWNER: "Owner",
  MANAGER: "Manager",
  GREETER: "Greeter",
  SALES_CRO: "Sales CRO",
  MARKETING_CRO: "Marketing CRO",
  SUPPORT: "Support",
};

export function roleLabel(role: string): string {
  return ROLE_LABELS[role as Role] ?? role;
}

export function canSeeFullCustomer(role: Role) {
  return role === "OWNER" || role === "MANAGER" || role === "MARKETING_CRO" || role === "SUPPORT";
}

export function marketingViewOnly(role: Role) {
  return role === "MARKETING_CRO";
}

export function canEditBusinessSettings(role: Role) {
  return role === "OWNER" || role === "MANAGER" || role === "SUPPORT";
}

export function canStartVisit(role: Role) {
  return role === "GREETER" || role === "MANAGER" || role === "SUPPORT";
}

export function canSellOnFloor(role: Role) {
  return role === "SALES_CRO" || role === "SUPPORT";
}

export function canManageCatalog(role: Role) {
  return role === "MANAGER" || role === "OWNER" || role === "SUPPORT";
}

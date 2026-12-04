import { en } from "@/lib/i18n/en";

export type MessageKey = keyof typeof en;
export type Dictionary = Partial<Record<MessageKey, string>>;

/** Add a language by creating e.g. `hi.ts` exporting a Dictionary and registering it here. */
const dictionaries: Record<string, Dictionary> = { en };

const locale = process.env.NEXT_PUBLIC_LOCALE && dictionaries[process.env.NEXT_PUBLIC_LOCALE] ? process.env.NEXT_PUBLIC_LOCALE : "en";

/** Looks up a UI string, falling back to English, and fills `{name}` placeholders. */
export function t(key: MessageKey, vars?: Record<string, string | number>) {
  const text = dictionaries[locale][key] ?? en[key] ?? key;
  return vars ? text.replace(/\{(\w+)\}/g, (_, k: string) => (k in vars ? String(vars[k]) : `{${k}}`)) : text;
}

import claude from "@/assets/brands/claude.svg";
import excel from "@/assets/brands/excel.svg";
import gemini from "@/assets/brands/gemini.svg";
import n8n from "@/assets/brands/n8n.svg";
import whatsapp from "@/assets/brands/whatsapp.svg";
import { SOURCE_LABEL } from "@/lib/labels";
import { cx } from "./ui";

// Brand logos from SVGL (svgl.app). Decorative: the text beside them carries the meaning.
/* eslint-disable @next/next/no-img-element */
export const WhatsAppIcon = ({ className }: { className?: string }) => <img src={whatsapp.src} alt="" aria-hidden className={cx("size-4 shrink-0", className)} />;
export const ExcelIcon = ({ className }: { className?: string }) => <img src={excel.src} alt="" aria-hidden className={cx("size-4 shrink-0", className)} />;

const LOGOS = { claude, excel, gemini, n8n, whatsapp };
export type Brand = keyof typeof LOGOS;
export const BrandLogo = ({ name, className }: { name: Brand; className?: string }) => <img src={LOGOS[name].src} alt="" aria-hidden className={cx("size-4 shrink-0", className)} />;

/** How a record was entered, with the WhatsApp logo for WhatsApp sources. */
export function SourceLabel({ source }: { source: string }) {
  return (
    <span className="inline-flex items-center gap-1.5">
      {source.startsWith("whatsapp") && <WhatsAppIcon className="size-3.5" />}
      {SOURCE_LABEL[source] ?? source}
    </span>
  );
}

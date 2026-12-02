import { ImageIcon } from "lucide-react";
import { cn } from "@/lib/utils";

/**
 * A placeholder for an illustration the designer will make: a dashed box that says what goes here.
 * Replace with <Image src="/brand/<file>.webp" …> once the file exists in public/brand/.
 */
export function ImageSlot({ file, description, className }: { file: string; description: string; className?: string }) {
  return (
    <figure aria-hidden className={cn("grid place-items-center rounded-[1.75rem] border-2 border-dashed border-[#C9BEDA] bg-lilac p-6 text-center", className)}>
      <div className="grid max-w-[20rem] justify-items-center gap-3">
        <ImageIcon className="size-10 text-[#B3A6C7]" strokeWidth={1.25} />
        <p className="text-sm font-medium text-ink">Illustration: {file}</p>
        <p className="text-sm text-soft">{description}</p>
      </div>
    </figure>
  );
}

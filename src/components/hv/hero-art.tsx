import Image from "next/image";
import { cn } from "@/lib/utils";

/** An illustration on the soft green rounded shape, sized and placed exactly like the landing-page hero. */
export function HeroArt({ src, width, height, className, priority = true }: { src: string; width: number; height: number; className?: string; priority?: boolean }) {
  return (
    <div className={cn("relative mx-auto aspect-square w-full max-w-[40rem]", className)}>
      <svg aria-hidden viewBox="0 0 640 640" className="absolute inset-0 size-full">
        <rect x="105" y="105" width="430" height="430" rx="120" transform="rotate(-35 320 320)" fill="#C6EBB0" />
      </svg>
      <Image src={src} alt="" width={width} height={height} priority={priority} className="absolute inset-0 m-auto h-[92%] w-auto object-contain" />
    </div>
  );
}

/**
 * Two-column hero: words and form on the left, art on the right, both vertically centred in the
 * first screen (the landing page's proportions: 1.15 : 1). Below lg the art is hidden.
 */
export function HeroLayout({ children, art }: { children: React.ReactNode; art: React.ReactNode }) {
  return (
    <div className="grid items-center gap-10 lg:min-h-[calc(100vh-16.25rem)] lg:grid-cols-[1.15fr_1fr]">
      <div className="grid w-full max-w-[47.5rem] content-start gap-8 lg:pl-12">{children}</div>
      <div className="hidden lg:block">{art}</div>
    </div>
  );
}

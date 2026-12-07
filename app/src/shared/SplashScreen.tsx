import { Skeleton } from "@/ui/primitives";

export function SplashScreen() {
  return (
    <div className="min-h-[100dvh] flex flex-col items-center justify-center bg-[#F7F8F6] px-6">
      <div className="w-full max-w-sm rounded-[12px] border border-[#E2E6E1] bg-white p-6 space-y-4">
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-[8px] bg-[#166534] text-white font-bold text-sm">
            LC
          </div>
          <div className="space-y-1.5 flex-1">
            <Skeleton className="h-4 w-28" />
            <Skeleton className="h-3 w-40" />
          </div>
        </div>
        <Skeleton className="h-10 w-full" />
        <Skeleton className="h-10 w-3/4" />
      </div>
    </div>
  );
}

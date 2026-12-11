export function SplashScreen() {
  return (
    <div className="min-h-[100dvh] flex flex-col items-center justify-center bg-[#F5F9FC] px-6">
      <div className="flex flex-col items-center gap-6 text-center">
        <img
          src="/logo.png"
          alt="Logikchain — Transparency · Community · Efficiency"
          className="h-52 w-52 sm:h-64 sm:w-64 object-contain select-none"
        />
        <div
          role="progressbar"
          aria-label="Loading Logikchain"
          className="h-1.5 w-44 overflow-hidden rounded-full bg-[#DCE4EC]"
        >
          <div className="h-full w-1/2 rounded-full bg-gradient-to-r from-[#10182C] via-[#007CB8] to-[#0C9488] animate-pulse" />
        </div>
      </div>
    </div>
  );
}

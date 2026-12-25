/** The first screen. The route renders it before the game code arrives, so keep this file free of game imports. */
export function Loading({ progress = 0 }: { progress?: number }) {
  const pct = Math.max(4, Math.min(100, progress * 100));
  return <div className='pr-loading'><h1 className='pr-logo'>Pocket <span>Rush</span></h1><div className='pr-bar' role='progressbar' aria-label='Loading' aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(progress * 100)}><i style={{ transform: `translateX(${pct - 100}%)` }} /></div></div>;
}

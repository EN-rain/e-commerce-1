import { useEffect, useState } from 'react';

interface IntroCurtainProps {
  onRevealStart: () => void;
  onComplete: () => void;
}

export function IntroCurtain({ onRevealStart, onComplete }: IntroCurtainProps) {
  const [phase, setPhase] = useState<'enter' | 'lift' | 'done'>('enter');

  useEffect(() => {
    const liftTimer = window.setTimeout(() => {
      setPhase('lift');
    }, 920);

    const revealTimer = window.setTimeout(() => {
      onRevealStart();
    }, 1080);

    const doneTimer = window.setTimeout(() => {
      setPhase('done');
      onComplete();
    }, 1680);

    return () => {
      window.clearTimeout(liftTimer);
      window.clearTimeout(revealTimer);
      window.clearTimeout(doneTimer);
    };
  }, [onRevealStart, onComplete]);

  if (phase === 'done') return null;

  const handleSkip = () => {
    setPhase('lift');
    onRevealStart();
    window.setTimeout(() => {
      setPhase('done');
      onComplete();
    }, 420);
  };

  return (
    <div
      role="presentation"
      onClick={handleSkip}
      className="fixed inset-0 z-[80] bg-[#0D0D0D] text-white flex flex-col items-center justify-center px-6 select-none cursor-pointer"
      style={{
        transform: phase === 'lift' ? 'translate3d(0, -100%, 0)' : 'translate3d(0, 0, 0)',
        transition: 'transform 760ms cubic-bezier(0.76, 0, 0.24, 1)',
      }}
    >
      <div className="w-full max-w-[360px] flex flex-col items-center text-center">
        {/* Masked Wordmark Rise */}
        <div className="overflow-hidden">
          <span className="block font-serif text-[46px] sm:text-[58px] font-normal leading-none tracking-[0.22em] pl-[0.22em] text-white intro-wordmark-rise">
            SORAIA
          </span>
        </div>

        {/* Precision Hairline Sweep */}
        <div className="w-full h-px bg-white/25 mt-6 overflow-hidden">
          <div className="w-full h-full bg-white intro-hairline-sweep" />
        </div>

        {/* Quiet Collection Line */}
        <div className="overflow-hidden mt-4">
          <p className="font-mono text-[11px] tracking-[0.18em] text-white/65 intro-sub-rise">
            AUTUMN / WINTER 26
          </p>
        </div>
      </div>
    </div>
  );
}

import { useQuery } from '@tanstack/react-query';
import { useRef, useState } from 'react';
import { api } from '../api/client';
import { animateFeedback, motionAllowed } from '../lib/motion';
import aluStrip from './alu-turn.webp';

export function useJournalStatus() {
  return useQuery({
    queryKey: ['journal', 'configured'],
    queryFn: () => api<{ configured: boolean }>('GET', '/journal/status'),
    staleTime: 0,
    retry: false,
  });
}

// Eight poses share a single strip. Start and end on a real pose, even when motion is interrupted.
const turn = [
  // elapsed ms, cell, height of the hop (%)
  [0, 0, 0], [440, 1, 0], [540, 0, 0],
  [700, 2, 5], [790, 3, 10], [870, 4, 12], [950, 5, 10], [1030, 6, 5],
  [1120, 7, 0], [1190, 7, 2], [1270, 7, 0],
] as const;
const duration = 1370;
const poses: Keyframe[] = turn.map(([ms, cell, height]) => ({
  offset: ms / duration, objectPosition: `${cell * 100 / 7}% 50%`,
  transform: `translateY(-${height}%)`, easing: 'steps(1, end)',
}));

export function GreenPlush({ interactive = false }: { interactive?: boolean }) {
  const bear = useRef<HTMLImageElement>(null);
  const heart = useRef<HTMLSpanElement>(null);
  const [front, setFront] = useState(false);

  function play(replay: boolean) {
    const image = bear.current;
    if (!image?.naturalWidth || document.hidden) return;
    if (!replay && document.activeElement instanceof HTMLInputElement) return;
    for (const element of [image, heart.current]) {
      element?.getAnimations?.().forEach(effect => effect.cancel());
    }
    if (!motionAllowed() || !image.animate) {
      if (replay) setFront(previous => !previous);
      return;
    }
    setFront(false);
    animateFeedback(image, poses, { duration, easing: 'linear' });
    animateFeedback(heart.current, [
      { transform: 'translateY(6px) scale(.5)', opacity: 0 },
      { transform: 'scale(1)', opacity: 1, offset: .25 },
      { transform: 'translateY(-7px)', opacity: 1, offset: .75 },
      { transform: 'translateY(-11px) scale(.8)', opacity: 0 },
    ], { duration: 770, delay: 1190, easing: 'steps(8, end)' });
  }

  const sprite = <img ref={bear} src={aluStrip} alt="" draggable={false}
    data-front={front || undefined} onLoad={interactive ? () => play(false) : undefined} />;
  if (!interactive) return <span className="journal-plush" aria-hidden="true">{sprite}</span>;
  return (
    <button type="button" className="journal-plush journal-turn" aria-label="让啊绿转身" title="点一下，啊绿转个身"
      onClick={() => play(true)}>
      <span className="journal-wall" aria-hidden="true" />
      {sprite}
      <span ref={heart} className="journal-spark" aria-hidden="true">
        <svg viewBox="0 0 8 7" shapeRendering="crispEdges">
          <path fill="#c03940" d="M1 0h2v1h2V0h2v1h1v3H7v1H6v1H5v1H3V6H2V5H1V4H0V1h1Z" />
          <path fill="#f56b54" d="M1 1h2v1h2V1h2v3H6v1H5v1H3V5H2V4H1Z" />
          <path fill="#ffe8c5" d="M2 1h1v1H2Z" />
        </svg>
      </span>
    </button>
  );
}

'use client';
import { useRef, useState } from 'react';
import VideoFacade from './VideoFacade';
import useEdgeHoverScroll from './useEdgeHoverScroll';
import useInfiniteCarousel from './useInfiniteCarousel';
import { shiftLoopKeys } from '../lib/infinite-scroll';
import { FALLBACK_TENK_COUNT } from '../lib/playlist-stats';

const LOOP_COPIES = [0, 1, 2];

function playKey(copy, id) {
  return `${copy}|${id}`;
}

function CarouselCard({ vid, copy, anchor, open, onToggle, playing, onPlay }) {
  const primary = copy === 1;
  return (
    <div
      className="carousel-card"
      data-loop-copy={copy}
      data-loop-key={vid.id}
      {...(anchor ? { 'data-loop-anchor': String(copy) } : {})}
      aria-hidden={primary ? undefined : true}
    >
      <div className="carousel-card__text">
        <div className="carousel-card__milestone">{vid.label}</div>
        <div className="carousel-card__before">
          <span className="carousel-card__before-label">Before:</span> {vid.sub.replace('Before: ', '')}
        </div>
      </div>

      {/* Middle: read more. Only renders the toggle if a bio exists. */}
      {vid.bio && (
        <div className="carousel-card__bio-section">
          <button
            className="carousel-card__readmore"
            tabIndex={primary ? 0 : -1}
            onClick={(e) => { e.stopPropagation(); onToggle(vid.id); }}
          >
            {open ? 'Read less ▲' : 'Read more ▼'}
          </button>
          <div className={`carousel-card__bio-body${open ? ' is-open' : ''}`}>
            <p className="carousel-card__bio">{vid.bio}</p>
          </div>
        </div>
      )}

      <div className="carousel-card__video">
        <VideoFacade
          videoId={vid.videoId}
          platform={vid.platform}
          title={vid.label}
          small
          playing={playing}
          onPlay={() => onPlay(vid.id, copy)}
          tabIndex={primary ? 0 : -1}
        />
      </div>
    </div>
  );
}

export default function VideoCarousel({ data, carouselIndex, tenkCount = FALLBACK_TENK_COUNT }) {
  const carousel = data.testimonialCarousels[carouselIndex];
  const videos = carousel?.videos || [];
  const wrapRef = useRef(null);
  const trackRef = useRef(null);
  const [openIds, setOpenIds] = useState(() => new Set());
  const [playing, setPlaying] = useState(() => new Set());

  const onShift = (copyShift, { transfer }) => {
    setPlaying((prev) => {
      if (prev.size === 0) return prev;
      if (!transfer) return new Set();
      const next = shiftLoopKeys(prev, copyShift);
      if (next.size === prev.size && [...next].every((key) => prev.has(key))) return prev;
      return next;
    });
  };

  useEdgeHoverScroll(wrapRef, trackRef);
  useInfiniteCarousel(wrapRef, trackRef, {
    enabled: videos.length > 0,
    resetKey: videos.map((vid) => vid.id).join(','),
    onShift,
  });

  if (!carousel) return null;

  const toggle = (id) => {
    setOpenIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const play = (id, copy) => {
    setPlaying((prev) => {
      const key = playKey(copy, id);
      if (prev.has(key)) return prev;
      const next = new Set(prev);
      next.add(key);
      return next;
    });
  };

  return (
    <section className="carousel-section">
      <div className="col">
        <div className="carousel-header reveal">
          <span className="eyebrow eyebrow--light">Here's over {tenkCount}x $10k/mo+ interviews with TSSC Members</span>
          <h2 className="headline headline--white">{carousel.headline}</h2>
        </div>
      </div>

      <div className="carousel-track-wrap reveal reveal--delay-1" ref={wrapRef}>
        <div className="loop-mask" aria-hidden="true" />
        <div
          className="carousel-track"
          ref={trackRef}
          role="region"
          aria-label={carousel.headline}
          style={{ paddingLeft: 'max(20px, calc((100vw - var(--col)) / 2))' }}
        >
          {LOOP_COPIES.map((copy) => videos.map((vid, index) => (
            <CarouselCard
              key={`${copy}-${vid.id}`}
              vid={vid}
              copy={copy}
              anchor={index === 0}
              open={openIds.has(vid.id)}
              onToggle={toggle}
              playing={playing.has(playKey(copy, vid.id))}
              onPlay={play}
            />
          )))}
        </div>
      </div>

      <div className="col">
        <div className="carousel-swipe-cue reveal reveal--delay-2">
          <img
            className="carousel-hint__arrow"
            src="/images/swipe-arrow.svg"
            alt=""
            width={96}
            height={32}
            aria-hidden="true"
          />
          <div className="carousel-hint">
            <span>Swipe to see more</span>
          </div>
        </div>
      </div>
    </section>
  );
}

'use client';
import { useRef, useState } from 'react';
import VideoFacade from './VideoFacade';
import useEdgeHoverScroll from './useEdgeHoverScroll';
import { FALLBACK_TENK_COUNT } from '../lib/playlist-stats';

function CarouselCard({ vid }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="carousel-card">
      {/* Top: milestone + before */}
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
            onClick={(e) => { e.stopPropagation(); setOpen(o => !o); }}
          >
            {open ? 'Read less ▲' : 'Read more ▼'}
          </button>
          <div className={`carousel-card__bio-body${open ? ' is-open' : ''}`}>
            <p className="carousel-card__bio">{vid.bio}</p>
          </div>
        </div>
      )}

      {/* Bottom: video always flush to card bottom */}
      <div className="carousel-card__video">
        <VideoFacade videoId={vid.videoId} platform={vid.platform} title={vid.label} small />
      </div>
    </div>
  );
}

export default function VideoCarousel({ data, carouselIndex, tenkCount = FALLBACK_TENK_COUNT }) {
  const carousel = data.testimonialCarousels[carouselIndex];
  const wrapRef = useRef(null);
  const trackRef = useRef(null);
  useEdgeHoverScroll(wrapRef, trackRef);
  if (!carousel) return null;

  return (
    <section className="carousel-section">
      <div className="col">
        <div className="carousel-header reveal">
          <span className="eyebrow eyebrow--light">Here's over {tenkCount}x $10k/mo+ interviews with TSSC Members</span>
          <h2 className="headline headline--white">{carousel.headline}</h2>
        </div>
      </div>

      <div className="carousel-track-wrap reveal reveal--delay-1" ref={wrapRef}>
        <div
          className="carousel-track"
          ref={trackRef}
          style={{ paddingLeft: 'max(20px, calc((100vw - var(--col)) / 2))' }}
        >
          {carousel.videos.map((vid) => (
            <CarouselCard key={vid.id} vid={vid} />
          ))}
          <div style={{ flexShrink: 0, width: '20px' }} />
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

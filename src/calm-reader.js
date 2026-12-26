'use strict';

const { READER_PASSAGES } = require('./constants');

/**
 * Adaptive Calm Reader — low-motor-effort, hands-free & neurodivergent-friendly
 * reading environment that responds gently to SmartSpectra breathing pace,
 * restlessness, double-blink, and head-nod signals.
 */
class AdaptiveCalmReader {
    constructor(elements) {
        this.els = elements;
        this.passages = READER_PASSAGES.map((p) => ({ ...p }));
        this.activeIndex = 0;
        this.handsFreeEnabled = true;
        this.breatherActive = false;
        this.breatherDismissedUntil = 0;
        this._breatherTimer = null;
        this._breatherSecondsLeft = 30;
        this.renderPassages();
    }

    setCustomText(rawText) {
        const cleaned = (rawText || '').trim();
        if (!cleaned) {
            this.passages = READER_PASSAGES.map((p) => ({ ...p }));
        } else {
            const chunks = cleaned
                .split(/\n\s*\n/)
                .map((s) => s.trim())
                .filter(Boolean);
            this.passages = chunks.map((body, idx) => ({
                title: `Passage ${idx + 1}`,
                body,
            }));
        }
        this.activeIndex = 0;
        this.renderPassages();
    }

    renderPassages() {
        const container = this.els.passagesContainer;
        if (!container) return;
        container.innerHTML = '';
        this.passages.forEach((p, idx) => {
            const article = document.createElement('article');
            article.className = 'reader-passage' + (idx === this.activeIndex ? ' active' : '');
            article.tabIndex = 0;
            article.setAttribute('role', 'region');
            article.setAttribute('aria-current', idx === this.activeIndex ? 'step' : 'false');

            const heading = document.createElement('h3');
            heading.className = 'reader-passage-title';
            heading.textContent = p.title;

            const para = document.createElement('p');
            para.className = 'reader-passage-body';
            para.textContent = p.body;

            article.appendChild(heading);
            article.appendChild(para);
            article.addEventListener('click', () => this.goTo(idx, 'pointer'));
            container.appendChild(article);
        });
        this._updateProgressIndicator();
    }

    goTo(index, source = 'keyboard') {
        const nextIdx = Math.max(0, Math.min(this.passages.length - 1, index));
        this.activeIndex = nextIdx;
        const nodes = this.els.passagesContainer?.querySelectorAll('.reader-passage') || [];
        nodes.forEach((node, idx) => {
            const isActive = idx === this.activeIndex;
            node.classList.toggle('active', isActive);
            node.setAttribute('aria-current', isActive ? 'step' : 'false');
            if (isActive && typeof node.scrollIntoView === 'function') {
                node.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
            }
        });
        this._updateProgressIndicator();
        if (source !== 'pointer') {
            this.announce(
                `Moved to ${this.passages[this.activeIndex].title} (${this.activeIndex + 1} of ${this.passages.length}) via ${source}.`,
            );
        }
    }

    next(source = 'keyboard') {
        const nextIdx = (this.activeIndex + 1) % this.passages.length;
        this.goTo(nextIdx, source);
    }

    previous(source = 'keyboard') {
        const prevIdx = (this.activeIndex - 1 + this.passages.length) % this.passages.length;
        this.goTo(prevIdx, source);
    }

    setHandsFreeEnabled(enabled) {
        this.handsFreeEnabled = Boolean(enabled);
    }

    applySnapshot(snapshot) {
        if (!snapshot || !snapshot.adaptation) return;
        const { reader, suggestBreather } = snapshot.adaptation;

        if (this.els.readerSurface) {
            this.els.readerSurface.style.setProperty('--reader-line-height', String(reader.lineHeight));
            this.els.readerSurface.style.setProperty(
                '--reader-letter-spacing',
                `${reader.letterSpacingEm}em`,
            );
            this.els.readerSurface.style.setProperty(
                '--reader-dim-opacity',
                String(reader.dimSurroundings),
            );
        }

        if (this.els.adaptationBanner) {
            this.els.adaptationBanner.textContent = reader.bannerMessage;
        }

        if (this.els.spacingReadout) {
            this.els.spacingReadout.textContent = `${reader.lineHeight.toFixed(2)}× line`;
        }

        // Gentle optional 30s breather suggestion (never forced, never medicalized)
        const now = Date.now();
        if (suggestBreather && !this.breatherActive && now > this.breatherDismissedUntil) {
            if (this.els.breatherCard) this.els.breatherCard.hidden = false;
        }

        // Hands-free passage navigation via SmartSpectra face gestures
        if (this.handsFreeEnabled && Array.isArray(snapshot.gestures)) {
            for (const g of snapshot.gestures) {
                if (g.type === 'double-blink' || g.type === 'head-nod') {
                    this.next(g.label);
                    break;
                }
            }
        }
    }

    startBreather() {
        if (this.els.breatherCard) this.els.breatherCard.hidden = false;
        this.breatherActive = true;
        this._breatherSecondsLeft = 30;
        this._renderBreatherState();
        if (this._breatherTimer) clearInterval(this._breatherTimer);
        this._breatherTimer = setInterval(() => {
            this._breatherSecondsLeft -= 1;
            if (this._breatherSecondsLeft <= 0) {
                this.stopBreather(true);
                return;
            }
            this._renderBreatherState();
        }, 1000);
        this.announce('Starting optional 30-second guided breather: slow 4-second inhale, 6-second exhale.');
    }

    stopBreather(completed = false) {
        if (this._breatherTimer) {
            clearInterval(this._breatherTimer);
            this._breatherTimer = null;
        }
        this.breatherActive = false;
        this.breatherDismissedUntil = Date.now() + 25_000;
        if (this.els.breatherCard) this.els.breatherCard.hidden = true;
        if (completed) {
            this.announce('30-second breather complete. Welcome back to reading.');
        }
    }

    _renderBreatherState() {
        const elapsed = 30 - this._breatherSecondsLeft;
        const cyclePos = elapsed % 10; // 4s inhale + 6s exhale (3 cycles = 30s)
        const cue = cyclePos < 4 ? 'Inhale gently (4s)' : 'Exhale slowly (6s)';
        if (this.els.breatherCue) {
            this.els.breatherCue.textContent = `${cue} · ${this._breatherSecondsLeft}s left`;
        }
        if (this.els.breatherBar) {
            const pct = Math.round((elapsed / 30) * 100);
            this.els.breatherBar.style.width = `${pct}%`;
        }
    }

    _updateProgressIndicator() {
        if (this.els.passageCounter) {
            this.els.passageCounter.textContent = `${this.activeIndex + 1} / ${this.passages.length}`;
        }
    }

    announce(message) {
        if (this.els.liveRegion) {
            this.els.liveRegion.textContent = message;
        }
    }

    destroy() {
        this.stopBreather(false);
    }
}

module.exports = {
    AdaptiveCalmReader,
};

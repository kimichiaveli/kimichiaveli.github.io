// Footer year
document.getElementById('year').textContent = new Date().getFullYear();

// Highlight the nav link for the section currently in view
const navLinks = [...document.querySelectorAll('.nav-links a[href^="#"]')];
const spySections = navLinks
	.map((link) => document.querySelector(link.getAttribute('href')))
	.filter(Boolean);

function updateActiveNav() {
	const marker = window.innerHeight * 0.4; // a section is "current" once its top passes 40% down the screen
	const atBottom = window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 4;

	let current = null;
	for (const section of spySections) {
		if (section.getBoundingClientRect().top <= marker) current = section;
	}
	// The last section can be too short to reach the marker, so activate it at the very bottom
	if (atBottom) current = spySections[spySections.length - 1];

	navLinks.forEach((link) => {
		const active = current && link.getAttribute('href') === `#${current.id}`;
		link.classList.toggle('is-active', active);
		if (active) link.setAttribute('aria-current', 'location');
		else link.removeAttribute('aria-current');
	});
}

// Only three sections are measured, so running on every scroll event is cheap
window.addEventListener('scroll', updateActiveNav, { passive: true });
window.addEventListener('resize', updateActiveNav);
updateActiveNav();

// Journey: draw a winding route through the timeline icons and put the rider on it.
// Positions come from the real layout, so it adapts to any screen width.
const journey = document.querySelector('.journey');

function drawJourney() {
	if (!journey) return;
	const svg = journey.querySelector('.journey-route');
	const route = svg.querySelector('path');
	const rider = journey.querySelector('.timeline-rider');
	const box = journey.getBoundingClientRect();

	const pts = [...journey.querySelectorAll('.timeline-icon')].map((el) => {
		const r = el.getBoundingClientRect();
		return { x: r.left - box.left + r.width / 2, y: r.top - box.top + r.height / 2 };
	});
	if (pts.length < 2) return;

	// Phones stack the steps vertically; desktop lays them out in a row
	const vertical = Math.abs(pts[1].y - pts[0].y) > Math.abs(pts[1].x - pts[0].x);
	const amp = vertical ? 14 : 30;

	// One curve per step, bending alternately to either side, like a ride trace
	const segments = [];
	for (let i = 1; i < pts.length; i++) {
		const a = pts[i - 1], b = pts[i];
		const side = i % 2 ? -1 : 1;
		const c = vertical
			? `C${a.x + side * amp} ${a.y + (b.y - a.y) * 0.35} ${b.x + side * amp} ${a.y + (b.y - a.y) * 0.65} ${b.x} ${b.y}`
			: `C${a.x + (b.x - a.x) * 0.35} ${a.y + side * amp} ${a.x + (b.x - a.x) * 0.65} ${b.y + side * amp} ${b.x} ${b.y}`;
		segments.push({ from: a, curve: c });
	}

	// On phones the route continues past "now" and turns right, where the rider rides
	let riderSegment = segments[segments.length - 1];
	let riderAt = 0.55;
	if (vertical) {
		const last = pts[pts.length - 1];
		const endY = box.height - 10;
		const tail = { from: last, curve: `C${last.x} ${endY} ${last.x} ${endY} ${last.x + 40} ${endY} L${last.x + 200} ${endY}` };
		segments.push(tail);
		riderSegment = tail;
		riderAt = 0.72;
	}

	svg.setAttribute('viewBox', `0 0 ${box.width} ${box.height}`);
	route.setAttribute('d', `M${pts[0].x} ${pts[0].y}` + segments.map((s) => s.curve).join(''));

	// Find the spot on the route (and its slope) for the rider's wheels
	const probe = document.createElementNS('http://www.w3.org/2000/svg', 'path');
	probe.setAttribute('d', `M${riderSegment.from.x} ${riderSegment.from.y}${riderSegment.curve}`);
	svg.appendChild(probe);
	const len = probe.getTotalLength();
	const p = probe.getPointAtLength(len * riderAt);
	const q = probe.getPointAtLength(Math.min(len, len * riderAt + 2));
	probe.remove();
	const angle = Math.atan2(q.y - p.y, q.x - p.x) * 180 / Math.PI;

	// Contact point between the wheels in the drawing's own coordinates (viewBox 64 × 60)
	// (computed width, not the on-screen box, which grows once the drawing is tilted)
	const scale = (parseFloat(getComputedStyle(rider).width) || 84) / 64;
	const cx = 32 * scale, cy = 57 * scale;
	rider.style.transformOrigin = `${cx}px ${cy}px`;
	rider.style.transform = `translate(${p.x - cx}px, ${p.y - cy}px) rotate(${angle}deg)`;
	rider.classList.add('is-placed');
}

drawJourney();
window.addEventListener('resize', drawJourney);
if (document.fonts) document.fonts.ready.then(drawJourney); // text reflow can move the steps

// Riding: pedals go round (faster on each downstroke), the cadence drifts a little,
// the body bobs twice per turn with the head following just behind, the hips rock,
// the elbows absorb the movement and the road adds a small, irregular buzz.
// All coordinates are in the drawing's own viewBox (64 × 60).
(function ride() {
	const rider = document.querySelector('.timeline-rider');
	if (!rider) return;
	const $ = (sel) => rider.querySelector(sel);
	const el = {
		all: $('.rider-all'), head: $('.rider-head'), pack: $('.rider-pack'),
		torso: $('.rider-torso'), neck: $('.rider-neck'), sleeve: $('.rider-sleeve'), forearm: $('.rider-forearm'),
		leg: $('.rider-leg'), farLeg: $('.rider-far-leg'), shoe: $('.rider-shoe'), farShoe: $('.rider-far-shoe'),
		crank: $('.rider-crank'),
	};
	if (Object.values(el).some((node) => !node)) return;
	const wheels = [...rider.querySelectorAll('.rider-wheel')];

	const HIP = { x: 26, y: 28 }, SHOULDER = { x: 37.5, y: 15.5 }, HAND = { x: 47, y: 26.5 };
	const BB = { x: 29, y: 48 }, CRANK = 4.2;
	const THIGH = 12.6, SHIN = 12.6, UPPER_ARM = 7.8, FOREARM = 7.6;
	const TURN = 2 * Math.PI;
	const f = (n) => n.toFixed(2);

	// Two-bone IK: joint position between `from` and `to`; side = -1 bends one way, +1 the other
	function joint(from, to, a, b, side) {
		const dx = to.x - from.x, dy = to.y - from.y;
		const d = Math.min(Math.hypot(dx, dy), a + b - 0.01);
		const dir = Math.atan2(dy, dx);
		const bend = Math.acos(Math.max(-1, Math.min(1, (a * a + d * d - b * b) / (2 * a * d))));
		return { x: from.x + a * Math.cos(dir + side * bend), y: from.y + a * Math.sin(dir + side * bend) };
	}
	const line = (...pts) => 'M' + pts.map((p) => `${f(p.x)} ${f(p.y)}`).join('L');

	function draw(s) {
		const hip = { x: HIP.x + s.hipX, y: HIP.y + s.hipY };
		const shoulder = { x: SHOULDER.x + s.swayX, y: SHOULDER.y + s.bob };

		// legs: feet on the pedals, knees bend forward
		const near = { x: BB.x + CRANK * Math.cos(s.crank), y: BB.y + CRANK * Math.sin(s.crank) };
		const far = { x: BB.x - CRANK * Math.cos(s.crank), y: BB.y - CRANK * Math.sin(s.crank) };
		el.leg.setAttribute('d', line(hip, joint(hip, near, THIGH, SHIN, -1), near));
		el.farLeg.setAttribute('d', line(hip, joint(hip, far, THIGH, SHIN, -1), far));
		el.shoe.setAttribute('d', `M${f(near.x - 1)} ${f(near.y + 0.3)}h3.6`);
		el.farShoe.setAttribute('d', `M${f(far.x - 1)} ${f(far.y + 0.3)}h3.6`);
		el.crank.setAttribute('d', line(near, far));

		// upper body follows the bob; hands stay on the bars, elbows take up the slack
		el.torso.setAttribute('d', `M${f(hip.x)} ${f(hip.y)}Q${f(30 + s.swayX * 0.6)} ${f(19 + s.bob * 0.7)} ${f(shoulder.x)} ${f(shoulder.y)}`);
		el.pack.setAttribute('transform', `translate(${f(s.swayX * 0.9)} ${f(s.bob * 0.9)})`);
		const elbow = joint(shoulder, HAND, UPPER_ARM, FOREARM, 1);
		const sleeveEnd = { x: shoulder.x + (elbow.x - shoulder.x) * 0.5, y: shoulder.y + (elbow.y - shoulder.y) * 0.5 };
		el.sleeve.setAttribute('d', line(shoulder, sleeveEnd));
		el.forearm.setAttribute('d', line(sleeveEnd, elbow, HAND));

		// head trails the body slightly
		el.neck.setAttribute('d', line({ x: 38.5 + s.swayX, y: 14 + s.bob }, { x: 40 + s.headX, y: 11.5 + s.headY }));
		el.head.setAttribute('transform', `translate(${f(s.headX)} ${f(s.headY)})`);

		// road buzz moves the whole drawing; wheels turn with the pedals
		el.all.setAttribute('transform', `translate(0 ${f(s.road)})`);
		wheels.forEach((w) => w.setAttribute('transform', `rotate(${f(s.wheel)} ${w.dataset.cx} 48)`));
	}

	const still = { crank: Math.PI * 0.3, hipX: 0, hipY: 0, swayX: 0, bob: 0, headX: 0, headY: 0, road: 0, wheel: 0 };
	draw(still);

	// Respect "reduce motion": keep the still pose
	if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;

	let crank = still.crank, wheel = 0, time = 0, last = 0;
	let nextBump = 2 + Math.random() * 3, bumpAge = 99, bumpSize = 0;

	function step(now) {
		const dt = last ? Math.min(0.05, (now - last) / 1000) : 0;
		last = now;
		time += dt;

		// cadence: about one turn per second, drifting slowly, quicker through each downstroke
		const drift = 1 + 0.07 * Math.sin(time * 0.9) + 0.04 * Math.sin(time * 2.3 + 1);
		const power = 1 + 0.16 * Math.cos(2 * crank);
		const dCrank = (TURN / 1.05) * drift * power * dt;
		crank += dCrank;
		wheel = (wheel + (dCrank * 180 / Math.PI) * 2.6) % 360; // gearing: wheel turns faster than the crank

		// an occasional pothole: a quick, decaying jolt every few seconds
		if (time > nextBump) { bumpAge = 0; bumpSize = 0.5 + Math.random() * 0.5; nextBump = time + 3 + Math.random() * 4; }
		bumpAge += dt;
		const bump = bumpAge < 0.5 ? -bumpSize * Math.exp(-bumpAge * 9) * Math.cos(bumpAge * 38) : 0;
		const buzz = 0.16 * Math.sin(time * 17) + 0.1 * Math.sin(time * 29.3 + 1.7) + 0.06 * Math.sin(time * 41.9 + 0.4);

		const bob = 0.4 * Math.cos(2 * crank) + bump * 0.6;
		draw({
			crank,
			hipX: 0.3 * Math.cos(crank),
			hipY: 0.15 * Math.cos(2 * crank) + bump * 0.3,
			swayX: 0.2 * Math.sin(2 * crank),
			bob,
			headX: 0.22 * Math.sin(2 * crank) + 0.15 * Math.sin(time * 0.5),
			headY: 0.4 * Math.cos(2 * crank - 0.7) + 0.1 * Math.sin(time * 1.3) + bump * 0.9,
			road: buzz + bump,
			wheel,
		});
		frame = requestAnimationFrame(step);
	}

	// Only animate while the timeline is on screen
	let frame = 0;
	new IntersectionObserver(([entry]) => {
		if (entry.isIntersecting && !frame) { last = 0; frame = requestAnimationFrame(step); }
		if (!entry.isIntersecting && frame) { cancelAnimationFrame(frame); frame = 0; }
	}).observe(rider);
})();

// Lightbox for project screenshots (native <dialog>: Esc closes it for free)
const lightbox = document.getElementById('lightbox');
const lightboxImg = lightbox.querySelector('img');

document.querySelectorAll('.card-media').forEach((btn) => {
	btn.addEventListener('click', () => {
		const thumb = btn.querySelector('img');
		lightboxImg.src = btn.dataset.full;
		lightboxImg.alt = thumb.alt;
		lightbox.showModal();
	});
});

lightbox.addEventListener('click', (e) => {
	// Close when clicking the backdrop or the close button, not the image itself
	if (e.target !== lightboxImg) lightbox.close();
});

// Reveal sections as they scroll into view
const revealEls = document.querySelectorAll('.reveal');
if ('IntersectionObserver' in window) {
	const io = new IntersectionObserver((entries) => {
		entries.forEach((entry) => {
			if (entry.isIntersecting) {
				entry.target.classList.add('is-visible');
				io.unobserve(entry.target);
			}
		});
	}, { threshold: 0.12, rootMargin: '0px 0px -40px 0px' });
	revealEls.forEach((el) => io.observe(el));
} else {
	revealEls.forEach((el) => el.classList.add('is-visible'));
}

// Contact form: send in the background and show a message inline.
// Without JavaScript the form still posts normally to Formspree.
const form = document.querySelector('.contact-form');
const status = form.querySelector('.form-status');

form.addEventListener('submit', async (e) => {
	e.preventDefault();
	const button = form.querySelector('button[type="submit"]');
	button.disabled = true;
	status.className = 'form-status';
	status.textContent = 'Sending…';

	try {
		const res = await fetch(form.action, {
			method: 'POST',
			body: new FormData(form),
			headers: { Accept: 'application/json' },
		});
		if (!res.ok) throw new Error(res.statusText);
		form.reset();
		status.classList.add('is-success');
		status.textContent = "Thanks! Your message is on its way. I'll get back to you soon.";
	} catch {
		status.classList.add('is-error');
		status.textContent = 'Something went wrong. Please try again, or email me directly.';
	} finally {
		button.disabled = false;
	}
});

# Product

<!-- impeccable:product-schema 1 -->

> **DRAFT for the owner to read (2026-12-22).** Assembled only from statements
> already in this repository (README, PRD.md, ECOSYSTEM.md, docs/BRAND.md,
> docs/ROADMAP.md, the landing copy and the code). Nothing here is a new ruling. Lines marked
> *Undecided* are open questions, not positions.

## Platform

web

## Users

- **A musician who plays more than one instrument, often in more than one band.**
  They take a backing track, isolate and learn their part, and play it with the
  song (PRD.md, persona A).
- **A producer or band leader** who follows what each member has delivered
  (PRD.md, persona B). Little of this is built.

*Undecided:* PRD.md describes a digital audio workstation with an instrumental
karaoke game; ECOSYSTEM.md describes an audio pipeline for music education and
remix tooling. README records which one leads as an open product decision.

## Product Purpose

Play along with a song on your own instrument and get scored. A person uploads
audio, the server separates it into stems, and the part they want to play becomes
notes to follow. Pitch and timing are scored from a microphone or a MIDI device.

## Positioning

The controller is the instrument the person already owns.

## Operating Context

- Used with an instrument in both hands, often at arm's length from the screen,
  in a dark or dim room. Controls must be findable at a glance and by keyboard.
- The browser asks for the microphone; without it a run is played but not scored.
- A second window, the audience view, can go to another screen on stage.
- Sign-in goes through the ecosystem's identity service. Its help text asks for
  the account invited to a workspace.

## Capabilities and Constraints

- Built: upload (WAV, FLAC, MP3, OGG, up to 50 MB), stem separation into vocals,
  bass, drums and other, mixer with pan, equaliser and reverb, performance mode
  for one to four players, setlists, stats and a leaderboard, projects.
- Guitar karaoke draws a fretboard from a transcription of the uploaded
  recording. It was built for a guitar alone.
- As of 2026-12-30, [Synesthesia](docs/architecture/synesthesia.md) lets a signed-in
  player perform on 62 modeled instruments, freeze a gesture and slow it down
  to inspect motion, pressure and pitch-linked colour.
- The [classical guitar studio](docs/architecture/guitar-acoustics.md) includes
  the whole guitar, bracing, soundboard motion and tap comparisons behind
  `TWIN_STAGE_ENABLED`. It stays off in production. The separate Vibes bank
  preview is local to development and standalone exports.
- MIDI editing, effect chains, cloud sync and real-time collaboration are later
  phases in docs/ROADMAP.md.
- English everywhere. The sign-in help is in English and Spanish.

*Undecided:*

- What "Get Started — It's Free" on the landing promises to someone who has not
  been invited.
- Whether the landing should say "any song", and for which recordings.
- Whether calibrated latency should change the score. It is measured and stored,
  and nothing reads it today.
- Whether an ended-early run should count.

## Brand Commitments

- The name is Nuit One, at nuit.one. Its meaning, voice (confident, minimalist,
  artist-centric, little DAW jargon) and visual direction are in docs/BRAND.md.
- Taglines in docs/BRAND.md: "One night. One take. Nuit One." and "Create.
  Record. Repeat." *Undecided:* the landing headline is a third line.
- The look as shipped is recorded in DESIGN.md.
- Geometry comes from the hyperobjects commons, with its provenance and licence
  (NOTICES.md).

## Evidence on Hand

- Two demo songs and one guitar étude, all generated for Nuit One.
- There are no testimonials, user counts, partner logos or press. Do not write
  copy that implies them.

## Product Principles

1. The part being played is the brightest thing on the screen.
2. Never grade what was not heard.
3. Say what the drawing is: a twin at true size is not a measured instrument.
4. When something fails, say what, and what to do next.

## Accessibility & Inclusion

The code aims at WCAG 2.2 AA: contrast, keyboard use, named controls, reduced
motion and meaning that does not depend on colour. No formal requirement has been
set.

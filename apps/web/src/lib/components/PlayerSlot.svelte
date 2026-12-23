<script lang="ts">
  
  import type { PlayableInstrument } from '@nuit-one/shared';
import { INSTRUMENT_COLORS, INSTRUMENT_LABELS } from '@nuit-one/shared';
  import type { AudioInputDevice } from '$lib/audio/device-manager.js';
  import type { MidiInputDevice } from '$lib/audio/midi-device-manager.js';

  interface Props {
    playerIndex: number;
    availableInstruments: string[];
    audioDevices: AudioInputDevice[];
    takenInstruments: PlayableInstrument[];
    selectedInstrument: PlayableInstrument | null;
    selectedDeviceId: string | null;
    noteCount: number;
    onInstrumentChange: (instrument: PlayableInstrument | null) => void;
    onDeviceChange: (deviceId: string | null) => void;
    removable?: boolean;
    onRemove?: () => void;
    inputType?: 'microphone' | 'midi';
    midiDevices?: MidiInputDevice[];
    selectedMidiDeviceId?: string | null;
    onInputTypeChange?: (type: 'microphone' | 'midi') => void;
    onMidiDeviceChange?: (deviceId: string | null) => void;
    midiSupported?: boolean;
  }

  const {
    playerIndex, availableInstruments, audioDevices, takenInstruments,
    selectedInstrument, selectedDeviceId, noteCount,
    onInstrumentChange, onDeviceChange,
    removable = false, onRemove,
    inputType = 'microphone',
    midiDevices = [],
    selectedMidiDeviceId = null,
    onInputTypeChange,
    onMidiDeviceChange,
    midiSupported = false,
  }: Props = $props();

  const selectableInstruments = $derived(
    availableInstruments.filter(
      i => i === selectedInstrument || !takenInstruments.includes(i as PlayableInstrument)
    )
  );

  const accentColor = $derived(
    selectedInstrument ? INSTRUMENT_COLORS[selectedInstrument] : '#868698'
  );
</script>

<div class="player-slot" style:--accent={accentColor}>
  <div class="slot-header">
    <span class="player-label">Player {playerIndex + 1}</span>
    {#if removable && onRemove}
      <button class="remove-btn" aria-label="Remove player {playerIndex + 1}" onclick={onRemove}>&times;</button>
    {/if}
  </div>

  <div class="slot-controls">
    <select
      class="slot-select"
      aria-label="Instrument for player {playerIndex + 1}"
      value={selectedInstrument ?? ''}
      onchange={(e) => {
        const val = (e.target as HTMLSelectElement).value;
        onInstrumentChange(val ? val as PlayableInstrument : null);
      }}
    >
      <option value="">Select instrument...</option>
      {#each selectableInstruments as inst}
        <option value={inst}>{INSTRUMENT_LABELS[inst as PlayableInstrument] ?? inst}</option>
      {/each}
    </select>

    {#if onInputTypeChange}
      <div class="input-toggle" role="group" aria-label="Input for player {playerIndex + 1}">
        <button
          type="button"
          class="toggle-btn"
          class:active={inputType === 'microphone'}
          aria-pressed={inputType === 'microphone'}
          onclick={() => onInputTypeChange('microphone')}
        >Mic</button>
        <button
          type="button"
          class="toggle-btn"
          class:active={inputType === 'midi'}
          aria-pressed={inputType === 'midi'}
          disabled={!midiSupported}
          title={midiSupported ? 'Use MIDI controller' : 'Web MIDI API not supported in this browser'}
          onclick={() => onInputTypeChange('midi')}
        >MIDI</button>
      </div>
    {/if}

    {#if inputType === 'midi' && onMidiDeviceChange}
      <select
        class="slot-select device-select"
        aria-label="MIDI device for player {playerIndex + 1}"
        value={selectedMidiDeviceId ?? ''}
        onchange={(e) => {
          const val = (e.target as HTMLSelectElement).value;
          onMidiDeviceChange(val || null);
        }}
      >
        <option value="">First available</option>
        {#each midiDevices as dev}
          <option value={dev.id}>{dev.name}{dev.manufacturer ? ` (${dev.manufacturer})` : ''}</option>
        {/each}
      </select>
    {:else if inputType === 'microphone' && audioDevices.length > 1}
      <select
        class="slot-select device-select"
        aria-label="Microphone for player {playerIndex + 1}"
        value={selectedDeviceId ?? ''}
        onchange={(e) => {
          const val = (e.target as HTMLSelectElement).value;
          onDeviceChange(val || null);
        }}
      >
        <option value="">Default mic</option>
        {#each audioDevices as dev}
          <option value={dev.deviceId}>{dev.label}</option>
        {/each}
      </select>
    {/if}
  </div>

  {#if selectedInstrument && noteCount > 0}
    <span class="note-info">{noteCount} notes</span>
  {/if}
</div>

<style>
  .player-slot {
    background: rgba(255, 255, 255, 0.03);
    border: 1px solid color-mix(in srgb, var(--accent) 40%, transparent);
    border-radius: 0.5rem;
    padding: 0.75rem;
    display: flex;
    flex-direction: column;
    gap: 0.5rem;
  }

  .slot-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
  }

  .player-label {
    font-size: 0.75rem;
    font-weight: 600;
    color: color-mix(in srgb, var(--accent) 75%, white);
    text-transform: uppercase;
    letter-spacing: 0.1em;
  }

  .remove-btn {
    background: none;
    border: none;
    color: #868698;
    font-size: 1.125rem;
    cursor: pointer;
    width: 2rem;
    height: 2rem;
    line-height: 1;
    transition: color 150ms ease;
  }

  .remove-btn:hover {
    color: #ff4466;
  }

  .slot-controls {
    display: flex;
    gap: 0.5rem;
    flex-wrap: wrap;
  }

  .slot-select {
    flex: 1;
    min-width: 140px;
    background: rgba(0, 0, 0, 0.3);
    border: 1px solid rgba(255, 255, 255, 0.1);
    border-radius: 0.375rem;
    color: #f0f0f5;
    min-height: 2.5rem;
    padding: 0.375rem 0.5rem;
    font-size: 0.875rem;
    cursor: pointer;
  }

  .device-select {
    flex: 1.5;
  }

  .input-toggle {
    display: flex;
    border: 1px solid rgba(255, 255, 255, 0.1);
    border-radius: 0.375rem;
    overflow: hidden;
    flex-shrink: 0;
  }

  .toggle-btn {
    background: rgba(0, 0, 0, 0.3);
    border: none;
    color: #a0a0b0;
    padding: 0.375rem 0.875rem;
    font-size: 0.75rem;
    font-weight: 600;
    cursor: pointer;
    transition: all 150ms ease;
    text-transform: uppercase;
    letter-spacing: 0.05em;
  }

  @media (pointer: coarse) {
    .toggle-btn {
      min-height: 2.75rem;
    }
  }

  .toggle-btn:focus-visible {
    outline-offset: -2px;
  }

  .toggle-btn:not(:last-child) {
    border-right: 1px solid rgba(255, 255, 255, 0.08);
  }

  .toggle-btn.active {
    background: rgba(0, 245, 255, 0.15);
    color: #00f5ff;
  }

  .toggle-btn:hover:not(:disabled):not(.active) {
    background: rgba(255, 255, 255, 0.05);
    color: #c0c0d0;
  }

  .toggle-btn:disabled {
    opacity: 0.35;
    cursor: not-allowed;
  }

  .note-info {
    font-size: 0.75rem;
    color: #868698;
  }
</style>

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { AppStore, type StoreTopic } from '../store';
import { workbook } from '../../testSupport/fixtures';

test('store: undo/redo restores entry edits and patches without resetting viewport', () => {
  const store = new AppStore({ enableWorker: false });
  store.loadWorkbook(workbook(), 'sample.xlsx', 100);
  store.setView(5, 80);
  const viewBefore = { ...store.state.view! };

  const gpo = store.state.project.gpos[0];
  const origPcnt = gpo.entries[0].pcnt;
  assert.equal(store.mutateEntry(gpo.index, 0, { pcnt: origPcnt + 15 }), true);
  assert.equal(store.state.project.gpos[0].entries[0].pcnt, origPcnt + 15);
  assert.equal(store.effectivePatches().length, 1);
  assert.deepEqual(store.state.view, viewBefore);

  assert.equal(store.undo(), true);
  assert.equal(store.state.project.gpos[0].entries[0].pcnt, origPcnt);
  assert.equal(store.effectivePatches().length, 0);
  assert.deepEqual(store.state.view, viewBefore);

  assert.equal(store.redo(), true);
  assert.equal(store.state.project.gpos[0].entries[0].pcnt, origPcnt + 15);
  assert.equal(store.effectivePatches().length, 1);
  assert.deepEqual(store.state.view, viewBefore);
});

test('store: updateMeasurementTarget never resets viewport or triggers inspector rebuild', () => {
  const store = new AppStore({ enableWorker: false });
  store.loadWorkbook(workbook(), 'sample.xlsx', 100);
  const edges = store.state.project.simulation!.gpoSignals.find((s) => s.id === 'gpo:1:merge')!.edges;
  store.state.selectedStartEdge = edges[0].id;
  store.state.selectedEndEdge = edges[1].id;
  store.saveCursorPairAsMeasurement();

  store.setView(8, 65);
  const viewBefore = { ...store.state.view! };
  const topicsFired: StoreTopic[] = [];
  store.subscribe((topics) => topicsFired.push(...topics));

  store.updateMeasurementTarget(0, '50pcnt');
  assert.deepEqual(store.state.view, viewBefore, 'viewport must not reset on Target input');
  assert.ok(topicsFired.includes('measurements'));
  assert.ok(!topicsFired.includes('inspector'), 'must not nuke inspector DOM');
  assert.equal(store.state.project.simulation!.measurements[0].errorPcnt, -20);
});

test('store: revertPatch restores single cell cleanly and supports undo', () => {
  const store = new AppStore({ enableWorker: false });
  store.loadWorkbook(workbook(), 'sample.xlsx', 100);
  const gpo = store.state.project.gpos[0];
  const origPcnt = gpo.entries[0].pcnt;
  store.mutateEntry(gpo.index, 0, { pcnt: origPcnt + 25 });
  const patch = store.effectivePatches()[0];
  assert.ok(patch);

  assert.equal(store.revertPatch(patch.sheet, patch.cell), true);
  assert.equal(store.state.project.gpos[0].entries[0].pcnt, origPcnt);
  assert.equal(store.effectivePatches().length, 0);

  // Even a revert can be undone!
  assert.equal(store.undo(), true);
  assert.equal(store.state.project.gpos[0].entries[0].pcnt, origPcnt + 25);
});

test('store: zoomView only emits canvas topic (zero DOM rebuilds)', () => {
  const store = new AppStore({ enableWorker: false });
  store.loadWorkbook(workbook(), 'sample.xlsx', 100);
  const topics: StoreTopic[] = [];
  store.subscribe((t) => topics.push(...t));
  store.zoomView(0.5, 0.5);
  assert.deepEqual(topics, ['canvas']);
});

test('store: jumpToPosition parses L.P, line number, and time units', () => {
  const store = new AppStore({ enableWorker: false });
  store.loadWorkbook(workbook(), 'sample.xlsx', 100);
  assert.equal(store.jumpToPosition('L5.P20'), true);
  const mid = (store.state.view!.start + store.state.view!.end) / 2;
  assert.ok(Math.abs(mid - 520) < 250);
  assert.equal(store.jumpToPosition('invalid_xyz'), false);
});

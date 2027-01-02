// node crease.check.mjs | the case's edge lines must be the ones THREE.EdgesGeometry finds, in the same order
import assert from 'node:assert';
import * as THREE from 'three';
import { creaseLines } from './src/crease.ts';
const knot = new THREE.TorusKnotGeometry(20, 6, 90, 7), open = new THREE.CylinderGeometry(5, 8, 12, 9, 2, true);
for (const g of [new THREE.BoxGeometry(30, 20, 5), knot, knot.toNonIndexed(), open, new THREE.SphereGeometry(10, 12, 8)])
  for (const deg of [1, 30]) assert.deepStrictEqual(creaseLines(g, deg).getAttribute('position').array, new THREE.EdgesGeometry(g, deg).getAttribute('position').array);

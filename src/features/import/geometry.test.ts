import { expect, it } from 'vitest'
import { isSimpleRing } from '../../lib/polygon'
import { clipRing, clipPolyline, repairRing, ringArea, simplifyRing, type Ring } from './geometry'
it('clips a concave L ring without replacing it by its hull', () => {
  const ring: Ring = [[-10,-10],[20,-10],[20,5],[5,5],[5,20],[-10,20]]
  const result = clipRing(ring, [0,0,10,10])
  expect(ringArea(result)).toBe(75)
  expect(isSimpleRing(result)).toBe(true)
})
it('repairs a bow-tie into two simple rings, before applying the area cutoff', () => {
  const repaired = repairRing([[0,0],[10,10],[0,10],[10,0]])
  expect(repaired).toHaveLength(2)
  expect(repaired.map(ringArea)).toEqual([25,25])
  expect(repaired.every(isSimpleRing)).toBe(true)
  expect(repairRing([[0,0],[2,2],[0,2],[2,0]])).toEqual([])
})
it('normalizes closure and drops degenerate/tiny rings', () => {
  expect(repairRing([[0,0],[4,0],[4,4],[0,4],[0,0]])[0]).toHaveLength(4)
  expect(repairRing([[0,0],[1,0],[2,0]])).toEqual([])
  expect(repairRing([])).toEqual([])
})
it('simplifies in metres', () => {
  expect(simplifyRing([[0,0],[5,0.1],[10,0],[10,10],[0,10]])).toHaveLength(4)
})
it('clips segments and retains disconnected runs', () => {
  expect(clipPolyline([[-2,0],[2,0]], [-1,-1,1,1])).toEqual([[[-1,0],[1,0]]])
  expect(clipPolyline([[-2,2],[2,2]], [-1,-1,1,1])).toEqual([])
  expect(clipPolyline([[0,0],[2,0],[2,2],[0,0]], [-1,-1,1,1])).toHaveLength(2)
})
it('repairs a concave clip into disconnected parts without losing their area', () => {
  const ring: Ring = [[0,0],[30,0],[30,30],[20,30],[20,10],[10,10],[10,30],[0,30]]
  const clipped = clipRing(ring,[-10,15,40,25])
  const repaired = repairRing(clipped)
  expect(repaired).toHaveLength(2)
  expect(repaired.map(ringArea)).toEqual([100,100])
  expect(repaired.every(isSimpleRing)).toBe(true)
})
it('repairs repeated touching vertices instead of throwing in unkinkPolygon', () => {
  const repaired = repairRing([[0,0],[10,0],[10,10],[5,5],[0,10],[5,5]])
  expect(repaired.map(ringArea)).toEqual([50])
  expect(repaired.every(isSimpleRing)).toBe(true)
})
it('keeps a polyline that never leaves the extent as one run', () => {
  // a + (b - a) can miss b by one float step; that must not read as "left the extent".
  let seed = 1
  const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647
  for (let n = 0; n < 200; n++) {
    const line: Ring = Array.from({length:10},():[number,number]=>[(random()-0.5)*380,(random()-0.5)*380])
    expect(clipPolyline(line,[-200,-200,200,200])).toHaveLength(1)
  }
})
it('drops a float-noise sliver left by dissolving a doubled clip edge (OSM 15392170, Nørrebro)', () => {
  // The frame's north edge (y = 200) clips this block into two parts joined by a doubled edge.
  const clipped: Ring = [[13.7975957,178.0033204],[14.1349864,178.6766321],[10.086299,182.043189],[7.7245647,179.0132879],[-1.7223725,187.0930196],[-2.3971537,186.083054],[-3.071935,187.0930196],[-2.7345443,187.7663299],[-7.1206223,191.8061895],[-10.1571378,188.4396401],[-12.5188721,190.4595701],[-5.0962786,199.2125891],[-0.0354194,194.8360818],[1.9889243,196.5193543],[6.3750022,192.8161538],[4.6880492,191.1328798],[6.0376116,189.7862602],[9.4115178,192.8161538],[13.1228145,189.7862602],[14.472377,191.4695347],[15.8219394,190.1229151],[17.8462831,190.4595701],[18.5210643,192.4794991],[19.1958456,192.4794991],[20.8827986,194.4994272],[19.8706268,195.1727363],[21.336634124101778,200],[-22.648317206052646,200],[-19.604075,194.8360818],[-21.2910281,193.8261179],[-20.2788563,192.4794991],[-23.6527624,190.796225],[-24.3275436,192.1428443],[-27.0266685,190.4595701],[-30.0631841,195.5093909],[-29.7257934,196.5193543],[-30.7379653,196.8560088],[-32.4249184,196.1826999],[-31.7501371,194.8360818],[-35.1240433,192.8161538],[-35.7988245,194.4994272],[-40.8596837,191.4695347],[-41.5344649,188.7762952],[-43.221418,187.7663299],[-46.2579335,188.4396401],[-63.8022455,178.0033204],[-84.0456823,178.0033204],[-44.69472432547384,200],[32.05709572725332,200],[24.931486,178.0033204]]
  const repaired = repairRing(clipped, 0)
  expect(repaired.every(isSimpleRing)).toBe(true)
  expect(repaired.map(r=>Math.round(ringArea(r)))).toEqual([508,504])
})

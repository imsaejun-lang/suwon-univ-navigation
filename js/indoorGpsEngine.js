/**
 * 수원대학교 스마트 캠퍼스 내비게이션 - 건물 외곽선(Polygon) 기반 실내 GPS 매핑 & 오차 보정 엔진
 * 1) 실제 건물 위경도 폴리곤(회전각·가로세로 비율 반영) ↔ 실내 도식화 도면 좌표(X, Y) 1:1 정방향/역방향 변환
 * 2) 복도 중심선 / 호실 영역 스냅(Snap) 및 지수 이동 평균(EMA) 스무딩으로 GPS 떨림 방지
 * 3) 사용자 오차 보정값(offsetLat, offsetLng) 및 확정 층/호실 상태를 프로토타입·전건물 도식화·원본 도면 간 100% 공유
 */
(function (global) {
  'use strict';

  const METERS_PER_DEG_LAT = 111320;
  const REF_LAT_RAD = (37.21 * Math.PI) / 180;
  const METERS_PER_DEG_LNG = 111320 * Math.cos(REF_LAT_RAD);

  // SUWON_VECTOR_MAP.buildings 이름 -> 앱 buildingId 매핑 테이블
  const VECTOR_NAME_TO_ID = {
    지능형SW융합대학: 'it_college',
    미래혁신관: 'future_innovation',
    중앙도서관: 'central_library',
    인문사회융합대학: 'humanities_college',
    사회관: 'law_college',
    라이프케어사이언스대학: 'science_college',
    혁신공과대학: 'eng_main',
    '제 1공학관': 'eng_building_1',
    '제 2공학관': 'eng_building_2',
    글로벌인재대학: 'global_talent',
    체육대학: 'sports_college',
    학생회관: 'student_union',
    디자인앤아트대학: 'art_college',
    조형관: 'sculpture_hall',
    고운첨단과학기술연구원: 'advanced_tech_inst',
    '고운기숙사 A동': 'dormitory_a',
    '고운기숙사 B동': 'dormitory_b',
    '고운기숙사 C동': 'dormitory_c',
    음악테크놀로지대학: 'music_college',
    '복지관(아마랜스홀)': 'amaranth_hall',
    '복지관 (아마랜스홀)': 'amaranth_hall',
    '수원대학교 복지관': 'amaranth_hall',
    ACE교육관: 'lecture_hall',
    경영공학대학: 'global_business',
    대학본부: 'main_building',
  };

  // IT대학 실제 외곽선(지능형SW융합대학) 기반 기본 폴리곤 폴백
  const IT_COLLEGE_FALLBACK_POLY = [
    [37.20983, 126.97466],
    [37.20988, 126.97538],
    [37.20989, 126.97578],
    [37.21006, 126.97578],
    [37.21058, 126.9757],
    [37.21046, 126.9747],
    [37.21011, 126.97468],
    [37.21005, 126.97461],
    [37.20983, 126.97466],
  ];

  // IT대학 실내 도면(0~100%) 좌표 범위 (서측 310호/언덕입구 ~ 동측 1F 주출입구/아트리움)
  const IT_FLOOR_BOUNDS_PCT = {
    minX: 6.0,
    maxX: 90.0,
    minY: 16.0,
    maxY: 86.0,
  };

  // 건물별 실제 지리 좌표계 ↔ 도식화 SVG 좌표계 회전 및 기준 외곽선 보정
  // - future_innovation:
  //   * 실제 서쪽(West) 주출입구 진입 -> 동쪽(East) 내부 이동 구조
  //   * 도식화 지도(건축 평면도 방위표 기준)는 주출입구(2F_ent_d2)가 상단(Top), 북쪽이 우측(Right)에 배치되어 시계 방향 90° 회전됨
  //   * 실제 서(W) ↔ 도면 상단(Top), 동(E) ↔ 하단(Bottom), 남(S) ↔ 좌측(Left), 북(N) ↔ 우측(Right)
  //   * 1F~8F 전 층이 동일한 CAD 좌표계(1F 전체 외곽선)를 공유하므로 기준 박스를 통일하여 2F 주출입구 및 코어 축 정렬 유지
  const BUILDING_SVG_ALIGNMENT = {
    future_innovation: {
      rotationCwDeg: 90,
      rotationOverrideDeg: -6.5,
      referenceSvgBounds: { minX: 52.5, maxX: 1089.5, minY: 79.0, maxY: 948.0 },
    },
  };

  const _basisCache = {};

  // 전 화면(전 건물 도식화 / 원본 도면) 공유 실내 GPS 상태
  const sharedState = {
    lastRawGps: null, // { lat, lng, accuracy, heading, speed, timestamp }
    offsetsByBuilding: {}, // { [buildingId]: { offsetLat, offsetLng, calibratedAt, anchorRoomLabel } }
    confirmedByBuilding: {}, // { [buildingId]: { floorId, roomId, roomNumber, roomName, confirmedAt } }
    smoothedPos: {}, // { [key]: { x, y } }
    motionState: {}, // { [key]: { anchorLat, anchorLng, lockedX, lockedY, lockedKind, lockedId, isStationary, outStreak, lastTs } }
  };

  function toMeters(lat, lng, refLat, refLng) {
    return {
      e: (lng - refLng) * METERS_PER_DEG_LNG,
      n: (lat - refLat) * METERS_PER_DEG_LAT,
    };
  }

  function fromMeters(e, n, refLat, refLng) {
    return {
      lat: refLat + n / METERS_PER_DEG_LAT,
      lng: refLng + e / METERS_PER_DEG_LNG,
    };
  }

  /**
   * 건물 ID에 대응하는 실제 외곽선(Polygon) 좌표 추출
   */
  function getBuildingPolygon(buildingId) {
    const bid = buildingId || 'it_college';
    if (global.SUWON_VECTOR_MAP && Array.isArray(global.SUWON_VECTOR_MAP.buildings)) {
      for (let i = 0; i < global.SUWON_VECTOR_MAP.buildings.length; i++) {
        const b = global.SUWON_VECTOR_MAP.buildings[i];
        if (!b || !b.name || !Array.isArray(b.coords) || b.coords.length < 3) continue;
        const mappedId = VECTOR_NAME_TO_ID[b.name.trim()];
        if (
          mappedId === bid ||
          (bid === 'dormitory' && mappedId === 'dormitory_a') ||
          (bid === 'natural_science_hall' && mappedId === 'science_college')
        ) {
          return b.coords;
        }
      }
    }

    if (bid === 'it_college') {
      return IT_COLLEGE_FALLBACK_POLY;
    }

    // 폴리곤 데이터가 없는 건물은 CAMPUS_NODES 중심점 기준 기본 56m x 36m 직사각 외곽선 생성
    const node = global.CAMPUS_NODES && global.CAMPUS_NODES[bid];
    const cLat = node ? node.lat : 37.21015;
    const cLng = node ? node.lng : 126.97525;
    const dLat = 18 / METERS_PER_DEG_LAT;
    const dLng = 28 / METERS_PER_DEG_LNG;
    return [
      [cLat - dLat, cLng - dLng],
      [cLat - dLat, cLng + dLng],
      [cLat + dLat, cLng + dLng],
      [cLat + dLat, cLng - dLng],
      [cLat - dLat, cLng - dLng],
    ];
  }

  /**
   * 건물 외곽선 폴리곤의 주축 회전각(theta) 및 가로·세로 정규화 기저 계산
   * - 건물 외곽선에서 가장 긴 변의 방향을 주축(회전각)으로 삼아 실제 건물 기울기 및 종횡비를 반영
   */
  function getBuildingGeoBasis(buildingId) {
    const bid = buildingId || 'it_college';
    if (_basisCache[bid]) return _basisCache[bid];

    const poly = getBuildingPolygon(bid);
    const nPts = poly.length > 1 && poly[0][0] === poly[poly.length - 1][0] && poly[0][1] === poly[poly.length - 1][1]
      ? poly.length - 1
      : poly.length;

    let sumLat = 0;
    let sumLng = 0;
    for (let i = 0; i < nPts; i++) {
      sumLat += poly[i][0];
      sumLng += poly[i][1];
    }
    const centerLat = sumLat / Math.max(1, nPts);
    const centerLng = sumLng / Math.max(1, nPts);

    const ptsM = [];
    for (let i = 0; i < nPts; i++) {
      ptsM.push(toMeters(poly[i][0], poly[i][1], centerLat, centerLng));
    }

    // 가장 긴 외곽선 변의 각도(동서 방향 축 기준 -45°~+45° 정규화)로 건물 회전각 산출
    let longestLen = 0;
    let bestAngle = 0;
    for (let i = 0; i < ptsM.length; i++) {
      const a = ptsM[i];
      const b = ptsM[(i + 1) % ptsM.length];
      const de = b.e - a.e;
      const dn = b.n - a.n;
      const len = Math.hypot(de, dn);
      if (len > longestLen) {
        longestLen = len;
        let ang = Math.atan2(dn, de); // 라디안 (동쪽=0, 반시계+)
        // 각도를 [-PI/4, PI/4]로 접어서 도면의 X축(서->동), Y축(북->남) 방향 일관성 보장
        while (ang > Math.PI / 4) ang -= Math.PI / 2;
        while (ang < -Math.PI / 4) ang += Math.PI / 2;
        bestAngle = ang;
      }
    }

    const align = BUILDING_SVG_ALIGNMENT[bid] || null;
    if (align && Number.isFinite(align.rotationOverrideDeg)) {
      bestAngle = (align.rotationOverrideDeg * Math.PI) / 180;
    }

    const cosT = Math.cos(bestAngle);
    const sinT = Math.sin(bestAngle);

    let minU = Infinity;
    let maxU = -Infinity;
    let minV = Infinity;
    let maxV = -Infinity;

    ptsM.forEach((p) => {
      // 회전된 로컬 건물 좌표계: u = 건물 서->동 축, v = 건물 남->북 축
      const u = p.e * cosT + p.n * sinT;
      const v = -p.e * sinT + p.n * cosT;
      if (u < minU) minU = u;
      if (u > maxU) maxU = u;
      if (v < minV) minV = v;
      if (v > maxV) maxV = v;
    });

    const spanU = Math.max(10, maxU - minU);
    const spanV = Math.max(10, maxV - minV);

    const basis = {
      buildingId: bid,
      centerLat,
      centerLng,
      rotationRad: bestAngle,
      rotationDeg: Math.round((bestAngle * 180) / Math.PI * 10) / 10,
      mapRotationCwDeg: (align && align.rotationCwDeg) || 0,
      cosT,
      sinT,
      minU,
      maxU,
      minV,
      maxV,
      spanU,
      spanV,
      aspectRatio: spanU / spanV,
      polygon: poly,
    };

    _basisCache[bid] = basis;
    return basis;
  }

  /**
   * 오차 보정값(offsetLat, offsetLng) 조회 및 저장
   */
  function getOffset(buildingId) {
    const bid = buildingId || 'it_college';
    return sharedState.offsetsByBuilding[bid] || { offsetLat: 0, offsetLng: 0 };
  }

  function setOffset(buildingId, offsetLat, offsetLng, meta = {}) {
    const bid = buildingId || 'it_college';
    sharedState.offsetsByBuilding[bid] = {
      offsetLat: Number(offsetLat) || 0,
      offsetLng: Number(offsetLng) || 0,
      calibratedAt: Date.now(),
      anchorRoomId: meta.roomId || null,
      anchorRoomLabel: meta.label || '',
    };
  }

  function clearOffset(buildingId) {
    const bid = buildingId || 'it_college';
    delete sharedState.offsetsByBuilding[bid];
    Object.keys(sharedState.smoothedPos).forEach((k) => {
      if (k.startsWith(bid + ':')) delete sharedState.smoothedPos[k];
    });
    Object.keys(sharedState.motionState).forEach((k) => {
      if (k.startsWith(bid + ':')) delete sharedState.motionState[k];
    });
  }

  function recordRawGps(gps) {
    if (!gps || !Number.isFinite(gps.lat) || !Number.isFinite(gps.lng)) return;
    const rawSpeed =
      gps.speed !== null && gps.speed !== undefined && !Number.isNaN(Number(gps.speed))
        ? Math.max(0, Number(gps.speed))
        : null;
    sharedState.lastRawGps = {
      lat: gps.lat,
      lng: gps.lng,
      accuracy: Number.isFinite(gps.accuracy) ? gps.accuracy : 15,
      heading: typeof gps.heading === 'number' && !Number.isNaN(gps.heading) ? gps.heading : 0,
      speed: rawSpeed,
      timestamp: gps.timestamp || Date.now(),
    };
  }

  /**
   * 2D 폴리곤 내부 포함 여부 검사 (실내 호실/섹터 영역 흡착용)
   */
  function isPointInPoly2D(px, py, poly) {
    if (!Array.isArray(poly) || poly.length < 3) return false;
    let inside = false;
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
      const xi = poly[i][0];
      const yi = poly[i][1];
      const xj = poly[j][0];
      const yj = poly[j][1];
      const intersect =
        yi > py !== yj > py &&
        px < ((xj - xi) * (py - yi)) / (yj - yi + 1e-12) + xi;
      if (intersect) inside = !inside;
    }
    return inside;
  }

  /**
   * [요구사항 1] 정지 데드밴드(Deadband) 필터 평가
   * - coords.speed가 0에 가깝거나(< 0.45 m/s), 직전 확정 GPS 좌표 대비 이동 거리가
   *   임계값(최소 4.5m ~ accuracy*0.42) 이내면 '정지 상태'로 판정하고 마커 이동을 차단(Lock)
   * - 1회성 실내 멀티패스 스파이크(순간 튐)도 연속 2회 이상 이탈 시에만 이동 전환
   */
  function evaluateStationaryDeadband(buildingId, floorId, options = {}) {
    const key = `${buildingId}:${floorId}`;
    const rawLat = Number.isFinite(options.rawLat)
      ? options.rawLat
      : sharedState.lastRawGps?.lat;
    const rawLng = Number.isFinite(options.rawLng)
      ? options.rawLng
      : sharedState.lastRawGps?.lng;
    const accuracy = Number.isFinite(options.accuracy)
      ? options.accuracy
      : (sharedState.lastRawGps?.accuracy || 12);
    const speed =
      options.speed !== null && options.speed !== undefined && !Number.isNaN(Number(options.speed))
        ? Math.max(0, Number(options.speed))
        : (sharedState.lastRawGps ? sharedState.lastRawGps.speed : null);
    const nowTs = options.timestamp || Date.now();

    const off = getOffset(buildingId);
    const calLat = Number.isFinite(rawLat) ? rawLat + off.offsetLat : NaN;
    const calLng = Number.isFinite(rawLng) ? rawLng + off.offsetLng : NaN;

    const prev = sharedState.motionState[key];
    if (options.instant || !prev || !Number.isFinite(calLat) || !Number.isFinite(calLng)) {
      const next = {
        anchorLat: calLat,
        anchorLng: calLng,
        lockedX: null,
        lockedY: null,
        lockedKind: null,
        lockedId: null,
        isStationary: false,
        outStreak: 0,
        lastTs: nowTs,
      };
      sharedState.motionState[key] = next;
      return { isStationary: false, deltaMeters: 0, deadbandMeters: 4.5, state: next };
    }

    const dm = toMeters(calLat, calLng, prev.anchorLat, prev.anchorLng);
    const deltaMeters = Math.hypot(dm.e, dm.n);
    const dtSec = Math.max(0.2, (nowTs - (prev.lastTs || nowTs)) / 1000);
    const impliedSpeed = deltaMeters / dtSec;

    // 동적 데드밴드 임계값: 기본 4.5m, 실내 정확도(accuracy) 반경의 42% 비례 상한 9.5m
    const deadbandMeters = Math.max(4.5, Math.min(9.5, accuracy * 0.42));
    const speedIsStill =
      speed !== null ? speed < 0.45 : impliedSpeed < 0.45;

    // 1) 속도가 거의 0이고 거리 변화가 데드밴드 이내 -> 확실한 정지 상태!
    if (speedIsStill && deltaMeters <= deadbandMeters) {
      prev.isStationary = true;
      prev.outStreak = 0;
      prev.lastTs = nowTs;
      return { isStationary: true, deltaMeters, deadbandMeters, state: prev };
    }

    // 2) 속도가 0인데 1회성 실내 GPS 튐(스파이크) 발생 -> 연속 2회 이상 이탈 확인 전까지 정지 Lock 유지
    if (speedIsStill && prev.isStationary && deltaMeters <= deadbandMeters * 1.65) {
      prev.outStreak = (prev.outStreak || 0) + 1;
      prev.lastTs = nowTs;
      if (prev.outStreak < 2) {
        return { isStationary: true, deltaMeters, deadbandMeters, state: prev };
      }
    }

    // 3) 실제 보행 이동 확인 -> 앵커 좌표 갱신 & 정지 잠금 해제
    prev.anchorLat = calLat;
    prev.anchorLng = calLng;
    prev.isStationary = false;
    prev.outStreak = 0;
    prev.lockedX = null;
    prev.lockedY = null;
    prev.lastTs = nowTs;
    return { isStationary: false, deltaMeters, deadbandMeters, state: prev };
  }

  /**
   * 점 (lat, lng)에서 건물 외곽선 폴리곤까지의 최단 거리(m) 계산 (폴리곤 내부면 0 반환)
   */
  function distanceToBuildingPolygonMeters(lat, lng, buildingId) {
    const poly = getBuildingPolygon(buildingId);
    if (!Array.isArray(poly) || poly.length < 3) return Infinity;
    // 폴리곤 내부 여부 검사 (lat/lng 기준)
    let inside = false;
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
      const xi = poly[i][0];
      const yi = poly[i][1];
      const xj = poly[j][0];
      const yj = poly[j][1];
      const intersect =
        yi > lng !== yj > lng &&
        lat < ((xj - xi) * (lng - yi)) / (yj - yi + 1e-12) + xi;
      if (intersect) inside = !inside;
    }
    if (inside) return 0;

    let minDist = Infinity;
    for (let i = 0; i < poly.length; i++) {
      const a = poly[i];
      const b = poly[(i + 1) % poly.length];
      const ma = toMeters(a[0], a[1], lat, lng);
      const mb = toMeters(b[0], b[1], lat, lng);
      const proj = projectPointToSegment(0, 0, ma.e, ma.n, mb.e, mb.n);
      if (proj.dist < minDist) minDist = proj.dist;
    }
    return minDist;
  }

  function getLastRawGps() {
    return sharedState.lastRawGps;
  }

  function getCalibratedGps(buildingId, rawLat, rawLng) {
    const lat = Number.isFinite(rawLat) ? rawLat : sharedState.lastRawGps?.lat;
    const lng = Number.isFinite(rawLng) ? rawLng : sharedState.lastRawGps?.lng;
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
    const off = getOffset(buildingId);
    return {
      lat: lat + off.offsetLat,
      lng: lng + off.offsetLng,
      rawLat: lat,
      rawLng: lng,
      offsetLat: off.offsetLat,
      offsetLng: off.offsetLng,
    };
  }

  /**
   * [정방향 변환] GPS (lat, lng) -> 건물 정규화 좌표 (nu, nv) ∈ [0, 1] x [0, 1]
   * - nu: 0(서쪽/도면 좌측) ~ 1(동쪽/도면 우측)
   * - nv: 0(북쪽/도면 상단) ~ 1(남쪽/도면 하단)
   */
  function gpsToNormalizedUV(buildingId, rawLat, rawLng, options = {}) {
    const basis = getBuildingGeoBasis(buildingId);
    const applyOffset = options.applyOffset !== false;
    const off = applyOffset ? getOffset(buildingId) : { offsetLat: 0, offsetLng: 0 };
    const lat = rawLat + off.offsetLat;
    const lng = rawLng + off.offsetLng;

    const m = toMeters(lat, lng, basis.centerLat, basis.centerLng);
    const u = m.e * basis.cosT + m.n * basis.sinT;
    const v = -m.e * basis.sinT + m.n * basis.cosT;

    let rawNu;
    let rawNv;
    if (basis.mapRotationCwDeg === 90) {
      // 시계 방향 90° 회전 정렬 (예: 미래혁신관):
      // - 실제 남(minV)->북(maxV) = 도면 좌(0)->우(1)
      // - 실제 서(minU, 주출입구)->동(maxU, 내부) = 도면 상(0)->하(1)
      rawNu = (v - basis.minV) / basis.spanV;
      rawNv = (u - basis.minU) / basis.spanU;
    } else {
      rawNu = (u - basis.minU) / basis.spanU;
      rawNv = (basis.maxV - v) / basis.spanV; // 북쪽(maxV)=0, 남쪽(minV)=1
    }
    const isInside = rawNu >= -0.25 && rawNu <= 1.25 && rawNv >= -0.25 && rawNv <= 1.25;

    return {
      nu: Math.max(0, Math.min(1, rawNu)),
      nv: Math.max(0, Math.min(1, rawNv)),
      rawNu,
      rawNv,
      isInside,
      basis,
    };
  }

  /**
   * [역방향 변환] 건물 정규화 좌표 (nu, nv) -> 실제 위경도 (lat, lng)
   */
  function normalizedUVToGps(buildingId, nu, nv) {
    const basis = getBuildingGeoBasis(buildingId);
    let u;
    let v;
    if (basis.mapRotationCwDeg === 90) {
      u = basis.minU + nv * basis.spanU;
      v = basis.minV + nu * basis.spanV;
    } else {
      u = basis.minU + nu * basis.spanU;
      v = basis.maxV - nv * basis.spanV;
    }
    const e = u * basis.cosT - v * basis.sinT;
    const n = u * basis.sinT + v * basis.cosT;
    return fromMeters(e, n, basis.centerLat, basis.centerLng);
  }

  /**
   * [IT대학 전용 0~100% 도면 좌표계] GPS -> (x, y)
   */
  function gpsToITFloorXY(rawLat, rawLng, options = {}) {
    const bounds = options.bounds || IT_FLOOR_BOUNDS_PCT;
    const { nu, nv, isInside, basis } = gpsToNormalizedUV('it_college', rawLat, rawLng, options);
    const x = bounds.minX + nu * (bounds.maxX - bounds.minX);
    const y = bounds.minY + nv * (bounds.maxY - bounds.minY);
    return { x, y, nu, nv, isInside, rotationDeg: basis.rotationDeg };
  }

  function itFloorXYToGps(x, y, options = {}) {
    const bounds = options.bounds || IT_FLOOR_BOUNDS_PCT;
    const nu = (x - bounds.minX) / (bounds.maxX - bounds.minX);
    const nv = (y - bounds.minY) / (bounds.maxY - bounds.minY);
    return normalizedUVToGps('it_college', nu, nv);
  }

  /**
   * [전 건물 23개동 SuwonBuildingMap SVG 좌표계] GPS -> SVG (x, y)
   */
  function getFloorShellBounds(floorData) {
    if (!floorData) return { minX: 0, maxX: 1000, minY: 0, maxY: 800 };
    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;

    const polys = floorData.shellBoundary && floorData.shellBoundary.length
      ? floorData.shellBoundary
      : [];
    polys.forEach((poly) => {
      poly.forEach((pt) => {
        if (pt[0] < minX) minX = pt[0];
        if (pt[0] > maxX) maxX = pt[0];
        if (pt[1] < minY) minY = pt[1];
        if (pt[1] > maxY) maxY = pt[1];
      });
    });

    if (!Number.isFinite(minX)) {
      const vb = floorData.viewBox || [0, 0, 1000, 800];
      return { minX: vb[0] + 40, maxX: vb[2] - 40, minY: vb[1] + 40, maxY: vb[3] - 40 };
    }
    return { minX, maxX, minY, maxY };
  }

  function gpsToPanelSvgXY(buildingId, floorData, rawLat, rawLng, options = {}) {
    const b = getFloorShellBounds(floorData);
    const align = BUILDING_SVG_ALIGNMENT[buildingId] || null;
    const ref = (align && align.referenceSvgBounds) || b;
    const { nu, nv, isInside, basis } = gpsToNormalizedUV(buildingId, rawLat, rawLng, options);
    let x = ref.minX + nu * (ref.maxX - ref.minX);
    let y = ref.minY + nv * (ref.maxY - ref.minY);
    if (align && align.referenceSvgBounds) {
      x = Math.max(b.minX, Math.min(b.maxX, x));
      y = Math.max(b.minY, Math.min(b.maxY, y));
    }
    return {
      x,
      y,
      nu,
      nv,
      isInside,
      bounds: b,
      rotationDeg: basis.rotationDeg + (basis.mapRotationCwDeg || 0),
    };
  }

  function panelSvgXYToGps(buildingId, floorData, x, y) {
    const b = getFloorShellBounds(floorData);
    const align = BUILDING_SVG_ALIGNMENT[buildingId] || null;
    const ref = (align && align.referenceSvgBounds) || b;
    const nu = (x - ref.minX) / Math.max(1, ref.maxX - ref.minX);
    const nv = (y - ref.minY) / Math.max(1, ref.maxY - ref.minY);
    return normalizedUVToGps(buildingId, nu, nv);
  }

  /**
   * 점 (px, py)를 선분 (ax, ay)-(bx, by)에 수직 투영
   */
  function projectPointToSegment(px, py, ax, ay, bx, by) {
    const dx = bx - ax;
    const dy = by - ay;
    const lenSq = dx * dx + dy * dy;
    if (lenSq < 1e-6) return { x: ax, y: ay, dist: Math.hypot(px - ax, py - ay) };
    const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / lenSq));
    const x = ax + t * dx;
    const y = ay + t * dy;
    return { x, y, dist: Math.hypot(px - x, py - y) };
  }

  /**
   * [스냅 + 정지 데드밴드 Lock + EMA 스무딩] IT대학 도면 좌표 보정
   * - 정지 판정 시 현재 속한 강의실 중심 또는 가장 가까운 복도 노드로 위치 마커를 안정적으로 흡착(Lock)
   * - 이동 중에는 EMA 저역 통과 필터로 부드러운 궤적 유지
   */
  function snapAndSmoothITPosition(indoorData, floorId, rawX, rawY, options = {}) {
    if (!indoorData || !indoorData.nodes) return { x: rawX, y: rawY, snappedTo: 'raw', isStationary: false };

    const smoothKey = `it_college:${floorId}`;
    const motion = evaluateStationaryDeadband('it_college', floorId, options);
    const prev = sharedState.smoothedPos[smoothKey];

    // 정지 상태이고 이미 흡착(Lock)된 좌표가 있으면 마커를 절대 흔들지 않고 고정 반환!
    if (
      motion.isStationary &&
      motion.state &&
      Number.isFinite(motion.state.lockedX) &&
      Number.isFinite(motion.state.lockedY)
    ) {
      sharedState.smoothedPos[smoothKey] = { x: motion.state.lockedX, y: motion.state.lockedY };
      return {
        x: motion.state.lockedX,
        y: motion.state.lockedY,
        snappedTo: motion.state.lockedKind || 'locked',
        nearestNodeId: motion.state.lockedId || null,
        isStationary: true,
      };
    }

    const nodes = indoorData.nodes;
    const edges = indoorData.edges || [];
    const evalX = motion.isStationary && prev ? prev.x : rawX;
    const evalY = motion.isStationary && prev ? prev.y : rawY;

    let bestCorridor = { x: evalX, y: evalY, dist: Infinity, kind: 'corridor', nodeId: null };
    let bestCorridorNode = { x: evalX, y: evalY, dist: Infinity, kind: 'corridor', nodeId: null };
    let bestRoom = { x: evalX, y: evalY, dist: Infinity, kind: 'classroom', nodeId: null };

    // 1. 해당 층 복도 간선 수직 투영 + 가장 가까운 복도 노드 탐색
    for (let i = 0; i < edges.length; i++) {
      const e = edges[i];
      if (e.isVertical) continue;
      const a = nodes[e.from];
      const b = nodes[e.to];
      if (!a || !b || a.floor !== floorId || b.floor !== floorId) continue;
      if (a.type !== 'corridor' && b.type !== 'corridor') continue;
      const proj = projectPointToSegment(evalX, evalY, a.x, a.y, b.x, b.y);
      if (proj.dist < bestCorridor.dist) {
        bestCorridor = { x: proj.x, y: proj.y, dist: proj.dist, kind: 'corridor', nodeId: a.id };
      }
    }

    Object.values(nodes).forEach((n) => {
      if (n.floor !== floorId) return;
      const d = Math.hypot(n.x - evalX, n.y - evalY);
      if (n.type === 'corridor' && d < bestCorridorNode.dist) {
        bestCorridorNode = { x: n.x, y: n.y, dist: d, kind: 'corridor', nodeId: n.id };
      }
      if ((n.type === 'classroom' || n.type === 'entrance') && d < bestRoom.dist) {
        bestRoom = { x: n.x, y: n.y, dist: d, kind: n.type, nodeId: n.id };
      }
    });

    // 정지 상태 진입 시: 강의실 내부 반경(<= 7.5%)이면 강의실 중심, 아니면 가장 가까운 복도 노드로 강력 흡착(Lock)!
    if (motion.isStationary && motion.state) {
      const lockTarget =
        bestRoom.dist <= 7.5 || bestRoom.dist < bestCorridorNode.dist * 0.92
          ? bestRoom
          : (bestCorridorNode.dist < 25 ? bestCorridorNode : bestCorridor);

      motion.state.lockedX = lockTarget.x;
      motion.state.lockedY = lockTarget.y;
      motion.state.lockedKind = lockTarget.kind;
      motion.state.lockedId = lockTarget.nodeId;
      sharedState.smoothedPos[smoothKey] = { x: lockTarget.x, y: lockTarget.y };
      return {
        x: lockTarget.x,
        y: lockTarget.y,
        snappedTo: lockTarget.kind,
        nearestNodeId: lockTarget.nodeId,
        isStationary: true,
      };
    }

    // 이동 중: 복도 중심선 또는 인접 호실로 스냅 + EMA 저역 통과 필터
    let bestPt = bestCorridor;
    if (bestRoom.dist < bestCorridor.dist * 0.92) {
      bestPt = bestRoom;
    }

    const targetX = bestPt.dist < 30 ? bestPt.x : rawX;
    const targetY = bestPt.dist < 30 ? bestPt.y : rawY;
    const alpha = options.instant ? 1 : (options.alpha || 0.34);

    let finalX = targetX;
    let finalY = targetY;
    if (prev && !options.instant) {
      const jump = Math.hypot(targetX - prev.x, targetY - prev.y);
      const a = jump > 35 ? 0.72 : alpha;
      finalX = prev.x + (targetX - prev.x) * a;
      finalY = prev.y + (targetY - prev.y) * a;
    }

    sharedState.smoothedPos[smoothKey] = { x: finalX, y: finalY };
    return {
      x: finalX,
      y: finalY,
      snappedTo: bestPt.kind,
      nearestNodeId: bestPt.nodeId,
      isStationary: false,
    };
  }

  /**
   * [스냅 + 정지 데드밴드 Lock + EMA 스무딩] SuwonBuildingMap 23개 전 건물 SVG 좌표 보정
   * - 정지 판정 시 현재 속해 있는 강의실(섹터 폴리곤 내부) 중심 또는 가장 가까운 복도 노드에 위치 고정(Lock)
   */
  function snapAndSmoothPanelPosition(buildingId, floorData, rawX, rawY, options = {}) {
    if (!floorData) return { x: rawX, y: rawY, snappedTo: 'raw', isStationary: false };

    const smoothKey = `${buildingId}:${floorData.floor}`;
    const motion = evaluateStationaryDeadband(buildingId, floorData.floor, options);
    const prev = sharedState.smoothedPos[smoothKey];

    // 이미 정지 잠금(Lock) 상태면 그대로 고정 반환 (떨림 0%)
    if (
      motion.isStationary &&
      motion.state &&
      Number.isFinite(motion.state.lockedX) &&
      Number.isFinite(motion.state.lockedY)
    ) {
      sharedState.smoothedPos[smoothKey] = { x: motion.state.lockedX, y: motion.state.lockedY };
      return {
        x: motion.state.lockedX,
        y: motion.state.lockedY,
        snappedTo: motion.state.lockedKind || 'locked',
        nearestSectorId: motion.state.lockedId || null,
        isStationary: true,
      };
    }

    const evalX = motion.isStationary && prev ? prev.x : rawX;
    const evalY = motion.isStationary && prev ? prev.y : rawY;

    let bestCorridor = { x: evalX, y: evalY, dist: Infinity, kind: 'corridor', sectorId: null };
    let bestCorridorNode = { x: evalX, y: evalY, dist: Infinity, kind: 'corridor', sectorId: null };
    let containingSector = null;
    let bestSector = { x: evalX, y: evalY, dist: Infinity, kind: 'classroom', sectorId: null };

    const cg = floorData.corridorGraph;
    if (cg && cg.nodes) {
      Object.values(cg.nodes).forEach((nd) => {
        if (!nd) return;
        const d = Math.hypot(nd.x - evalX, nd.y - evalY);
        if (d < bestCorridorNode.dist) {
          bestCorridorNode = { x: nd.x, y: nd.y, dist: d, kind: 'corridor', sectorId: null };
        }
      });
      if (Array.isArray(cg.edges)) {
        for (let i = 0; i < cg.edges.length; i++) {
          const e = cg.edges[i];
          const a = cg.nodes[e.from];
          const b = cg.nodes[e.to];
          if (!a || !b) continue;
          const proj = projectPointToSegment(evalX, evalY, a.x, a.y, b.x, b.y);
          if (proj.dist < bestCorridor.dist) {
            bestCorridor = { x: proj.x, y: proj.y, dist: proj.dist, kind: 'corridor', sectorId: null };
          }
        }
      }
    }

    if (Array.isArray(floorData.sectors)) {
      floorData.sectors.forEach((sec) => {
        if (!sec || sec.type === 'void' || !sec.center) return;
        if (!containingSector && sec.polygon && isPointInPoly2D(evalX, evalY, sec.polygon)) {
          containingSector = {
            x: sec.center[0],
            y: sec.center[1],
            dist: 0,
            kind: sec.type,
            sectorId: sec.id,
          };
        }
        const d = Math.hypot(sec.center[0] - evalX, sec.center[1] - evalY);
        if (d < bestSector.dist) {
          bestSector = { x: sec.center[0], y: sec.center[1], dist: d, kind: sec.type, sectorId: sec.id };
        }
      });
    }

    // 정지 판정 시: 속해 있는 강의실/섹터 내부 중심 우선 흡착, 복도에 있으면 가장 가까운 복도 노드에 고정!
    if (motion.isStationary && motion.state) {
      const lockTarget =
        containingSector ||
        (bestSector.dist < bestCorridorNode.dist * 0.88 ? bestSector : bestCorridorNode);
      const lx = Number.isFinite(lockTarget.dist) ? lockTarget.x : evalX;
      const ly = Number.isFinite(lockTarget.dist) ? lockTarget.y : evalY;

      motion.state.lockedX = lx;
      motion.state.lockedY = ly;
      motion.state.lockedKind = lockTarget.kind;
      motion.state.lockedId = lockTarget.sectorId;
      sharedState.smoothedPos[smoothKey] = { x: lx, y: ly };
      return {
        x: lx,
        y: ly,
        snappedTo: lockTarget.kind,
        nearestSectorId: lockTarget.sectorId,
        isStationary: true,
      };
    }

    // 이동 중: 복도/섹터 스냅 + EMA 저역 통과 스무딩
    let bestPt = containingSector || bestCorridor;
    if (!containingSector && bestSector.dist < bestCorridor.dist * 0.88) {
      bestPt = bestSector;
    }

    const targetX = Number.isFinite(bestPt.dist) ? bestPt.x : rawX;
    const targetY = Number.isFinite(bestPt.dist) ? bestPt.y : rawY;
    const alpha = options.instant ? 1 : (options.alpha || 0.34);

    let finalX = targetX;
    let finalY = targetY;
    if (prev && !options.instant) {
      finalX = prev.x + (targetX - prev.x) * alpha;
      finalY = prev.y + (targetY - prev.y) * alpha;
    }

    sharedState.smoothedPos[smoothKey] = { x: finalX, y: finalY };
    return {
      x: finalX,
      y: finalY,
      snappedTo: bestPt.kind,
      nearestSectorId: bestPt.sectorId,
      isStationary: false,
    };
  }

  /**
   * [2단계 보정용] IT대학 특정 층에서 (x, y)와 가장 가까운 호실 및 인접 호실 N개 거리순 반환
   */
  function findNearestITRooms(indoorData, floorId, x, y, count = 5) {
    if (!indoorData || !indoorData.nodes) return [];
    const normalizedFloor = String(floorId || '3F').toUpperCase();
    const rooms = Object.values(indoorData.nodes).filter(
      (n) => n.floor === normalizedFloor && n.type === 'classroom'
    );
    return rooms
      .map((room) => ({
        room,
        dist: Math.hypot(room.x - x, room.y - y),
      }))
      .sort((a, b) => a.dist - b.dist)
      .slice(0, count);
  }

  /**
   * [2단계 보정용] 전 건물 SuwonBuildingMap 특정 층에서 (x, y)와 가장 가까운 섹터 N개 거리순 반환
   */
  function findNearestPanelSectors(floorData, x, y, count = 5) {
    if (!floorData || !Array.isArray(floorData.sectors)) return [];
    const candidates = floorData.sectors.filter(
      (s) =>
        s &&
        s.type !== 'void' &&
        s.type !== 'stairs' &&
        s.type !== 'elevator' &&
        s.corridorNodeId &&
        Array.isArray(s.center)
    );
    return candidates
      .map((sector) => ({
        sector,
        dist: Math.hypot(sector.center[0] - x, sector.center[1] - y),
      }))
      .sort((a, b) => a.dist - b.dist)
      .slice(0, count);
  }

  /**
   * 사용자가 특정 호실로 오차를 보정했을 때 offsetLat, offsetLng 계산·저장
   */
  function calibrateToITRoom(roomNode, rawLat, rawLng) {
    if (!roomNode) return null;
    const baseRaw =
      Number.isFinite(rawLat) && Number.isFinite(rawLng)
        ? { lat: rawLat, lng: rawLng }
        : sharedState.lastRawGps;

    const targetGps = itFloorXYToGps(roomNode.x, roomNode.y);
    let offsetLat = 0;
    let offsetLng = 0;
    if (baseRaw && Number.isFinite(baseRaw.lat) && Number.isFinite(baseRaw.lng)) {
      offsetLat = targetGps.lat - baseRaw.lat;
      offsetLng = targetGps.lng - baseRaw.lng;
      setOffset('it_college', offsetLat, offsetLng, {
        roomId: roomNode.id,
        label: roomNode.roomNumber || roomNode.name,
      });
    }

    // 스무딩 및 정지 데드밴드 앵커도 보정된 호실 중심으로 즉시 동기화
    sharedState.smoothedPos[`it_college:${roomNode.floor}`] = { x: roomNode.x, y: roomNode.y };
    sharedState.motionState[`it_college:${roomNode.floor}`] = {
      anchorLat: targetGps.lat,
      anchorLng: targetGps.lng,
      lockedX: roomNode.x,
      lockedY: roomNode.y,
      lockedKind: 'classroom',
      lockedId: roomNode.id,
      isStationary: true,
      outStreak: 0,
      lastTs: Date.now(),
    };
    sharedState.confirmedByBuilding.it_college = {
      floorId: roomNode.floor,
      roomId: roomNode.id,
      roomNumber: roomNode.roomNumber || roomNode.name,
      roomName: roomNode.name || roomNode.roomNumber,
      confirmedAt: Date.now(),
    };

    return { offsetLat, offsetLng, targetGps };
  }

  function calibrateToPanelSector(buildingId, floorData, sector, rawLat, rawLng) {
    if (!floorData || !sector || !sector.center) return null;
    const baseRaw =
      Number.isFinite(rawLat) && Number.isFinite(rawLng)
        ? { lat: rawLat, lng: rawLng }
        : sharedState.lastRawGps;

    const targetGps = panelSvgXYToGps(buildingId, floorData, sector.center[0], sector.center[1]);
    let offsetLat = 0;
    let offsetLng = 0;
    if (baseRaw && Number.isFinite(baseRaw.lat) && Number.isFinite(baseRaw.lng)) {
      offsetLat = targetGps.lat - baseRaw.lat;
      offsetLng = targetGps.lng - baseRaw.lng;
      setOffset(buildingId, offsetLat, offsetLng, {
        roomId: sector.id,
        label: sector.roomNumber || sector.name,
      });
    }

    sharedState.smoothedPos[`${buildingId}:${floorData.floor}`] = {
      x: sector.center[0],
      y: sector.center[1],
    };
    sharedState.motionState[`${buildingId}:${floorData.floor}`] = {
      anchorLat: targetGps.lat,
      anchorLng: targetGps.lng,
      lockedX: sector.center[0],
      lockedY: sector.center[1],
      lockedKind: sector.type || 'classroom',
      lockedId: sector.id,
      isStationary: true,
      outStreak: 0,
      lastTs: Date.now(),
    };
    sharedState.confirmedByBuilding[buildingId] = {
      floorId: floorData.floor,
      roomId: sector.id,
      roomNumber: sector.roomNumber || sector.shortLabel || sector.name,
      roomName: sector.name || sector.roomNumber || sector.id,
      confirmedAt: Date.now(),
    };

    return { offsetLat, offsetLng, targetGps };
  }

  function getConfirmedLocation(buildingId) {
    return sharedState.confirmedByBuilding[buildingId || 'it_college'] || null;
  }

  function setConfirmedLocation(buildingId, info) {
    sharedState.confirmedByBuilding[buildingId || 'it_college'] = {
      ...info,
      confirmedAt: Date.now(),
    };
  }

  global.IndoorGpsEngine = {
    sharedState,
    getBuildingPolygon,
    getBuildingGeoBasis,
    getOffset,
    setOffset,
    clearOffset,
    recordRawGps,
    getLastRawGps,
    getCalibratedGps,
    gpsToNormalizedUV,
    normalizedUVToGps,
    gpsToITFloorXY,
    itFloorXYToGps,
    getFloorShellBounds,
    gpsToPanelSvgXY,
    panelSvgXYToGps,
    snapAndSmoothITPosition,
    snapAndSmoothPanelPosition,
    evaluateStationaryDeadband,
    distanceToBuildingPolygonMeters,
    findNearestITRooms,
    findNearestPanelSectors,
    calibrateToITRoom,
    calibrateToPanelSector,
    getConfirmedLocation,
    setConfirmedLocation,
  };
})(window);

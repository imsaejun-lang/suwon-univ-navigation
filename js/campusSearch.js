/**
 * 수원대학교 캠퍼스 전 건물(23개동) 공통 연관 검색·자동완성 엔진
 * - 1글자 이상(query.length >= 1) 입력 즉시 건물명 + 내부 호실 연관 검색
 * - 공백 및 가운뎃점(·, ㆍ, •) 무시, 대소문자 비구분 정규화
 * - 호실 단독 필드(roomNumber, name, subName, aliases) 및 [건물명 + 호수/명칭/보조명/별칭] 조합 검색
 * - 3단계 정렬 우선순위:
 *   1) 검색어로 시작하는 건물명
 *   2) 매칭된 건물의 내부 호실 목록 (층·호수 오름차순, 추가 호실 필터 적용)
 *   3) 검색어가 이름 중간에 포함된 일반 호실·장소
 */
(function (global) {
  'use strict';

  const BUILDING_ALIASES = {
    it_college: ['it', 'it대', 'it대학', '아이티', '아이티대', '아이티대학', '지능형', '지능형sw', '지능형sw융합대학', 'sw', '소프트웨어', '컴공', '컴퓨터', '정보보호', '데이터과학'],
    global_business: ['경상', '경상관', '글로벌경상', '글로벌경상관', '경상대', '경영', '경제', '경영공학대학', '회계', '호텔'],
    future_innovation: ['미래', '미래관', '미래혁신', '미래혁신관', '혁신관', '미혁', '메이커스페이스'],
    central_library: ['중도', '도서관', '중앙도서관', '열람실'],
    student_union: ['학생회관', '학관', '학회관', '학식', '학생식당'],
    humanities_college: ['인문', '인문대', '인문대학', '인문사회', '인문사회대학', '인문사회융합대학'],
    law_college: ['법정', '법대', '법정대', '법정대학', '사회관', '법학', '행정'],
    science_college: ['자연', '자과', '자과대', '자연대', '자연과학', '자연과학대학', '라이프케어', '라이프케어사이언스대학'],
    natural_science_hall: ['자연과학관', '자연관'],
    eng_main: ['혁신공과', '혁신공과대학', '공대본관', '공과대학', '공대', '혁신공학', '4공학', '제4공학'],
    eng_building_1: ['1공학', '제1공학', '제1공학관', '1공대', '공대1', '건축', '토목'],
    eng_building_2: ['2공학', '제2공학', '제2공학관', '2공대', '공대2', '산공', '도시'],
    global_talent: ['글로벌인재', '글로벌인재대학', '생활과학', '생활과학대학', '외국어'],
    sports_college: ['체대', '체육', '체육대학', '체육관', '무용'],
    art_college: ['미대', '미술', '미술대학', '디자인앤아트', '디자인앤아트대학'],
    sculpture_hall: ['조형', '조형관'],
    advanced_tech_inst: ['고운첨단', '첨단과학', '첨단과학기술연구원', '연구원', '고운첨단과학기술연구원'],
    dormitory_a: ['기숙사', '고운기숙사', '기숙사a', '고운기숙사a동', 'a동', '생활관', '고운학사'],
    dormitory_b: ['기숙사b', '고운기숙사b동', 'b동'],
    dormitory_c: ['기숙사c', '고운기숙사c동', 'c동'],
    music_college: ['음대', '음악', '음악대학', '음악테크놀로지대학', '벨칸토'],
    amaranth_hall: ['복지관', '아마랜스', '아마랜스홀', '아마란스', '아마란스홀', '문화예술'],
    lecture_hall: ['종합강의동', '종강', 'ace', 'ace교육관', '에이스', '교양학관'],
    main_building: ['본관', '대학본관', '본부', '대학본부', '총장실', '교무처'],
  };

  const SECTOR_TYPE_LABELS = {
    classroom: '강의실',
    office: '사무실/연구실',
    lounge: '휴게실',
    facility: '편의시설',
    auditorium: '대강당/홀',
    restroom_men: '남자화장실',
    restroom_women: '여자화장실',
    stairs: '계단',
    elevator: '엘리베이터',
    entrance: '출입구',
    void: '오픈공간',
  };

  const PANEL_TO_CAMPUS_ID = {
    natural_science_hall: 'science_college',
    dormitory_a: 'dormitory',
    dormitory_b: 'dormitory',
    dormitory_c: 'dormitory',
  };

  let _cachedKey = null;
  let _compiled = null;

  function normalizeText(str) {
    return String(str || '')
      .toLowerCase()
      .replace(/[\s·ㆍ•‧∙]+/g, '');
  }

  function stripHoSuffix(normStr) {
    return String(normStr || '').replace(/호$/, '');
  }

  function shortBuildingName(raw) {
    return String(raw || '')
      .replace(/\s*\([^)]*\)\s*/g, '')
      .trim();
  }

  function formatFloorKo(floorId) {
    return String(floorId || '')
      .replace(/^B(\d+)F$/i, '지하 $1층')
      .replace(/F$/i, '층');
  }

  function parseFloorRank(floorId) {
    const f = String(floorId || '').toUpperCase().trim();
    const bm = f.match(/^B(\d+)F?$/);
    if (bm) return 100 + parseInt(bm[1], 10); // 지하층은 지상층 뒤로 정렬
    const gm = f.match(/^(\d+)F?$/);
    if (gm) return parseInt(gm[1], 10);
    return 90;
  }

  function extractRoomSortMeta(rn, name, shortLabel, type) {
    const rawRn = String(rn || '').trim();
    const m = rawRn.match(/^(?:B)?(\d+)/i);
    if (m) {
      return { group: 0, num: parseInt(m[1], 10), raw: rawRn };
    }
    const text = `${shortLabel || ''} ${name || ''}`;
    const isUtility = /(휀룸|기계실|전기실|창고|탱크|주차장|발전기|저수조|공조|펌프|변전|방풍|정화조|EPS|TPS|AD|PD|RA\b)/i.test(text);
    const isPrimaryNamed =
      !isUtility &&
      (type === 'lounge' ||
        type === 'auditorium' ||
        type === 'office' ||
        type === 'classroom' ||
        /(카페|CU|편의점|도서|열람|식당|매점|강당|극장|회의|세미나|상담|사무실|학생회)/i.test(text));
    return { group: isPrimaryNamed ? 1 : 2, num: 99999, raw: text };
  }

  function formatRoomDisplayLabel(rec) {
    const sl = String(rec.sl || rec.shortLabel || '').trim();
    const nm = String(rec.n || rec.name || '').trim();
    const rn = String(rec.rn || rec.roomNumber || '').trim();
    if (sl && /\d+호(?:\s*\/\s*\d+호)?\s*\(/.test(sl)) return sl;
    if (nm && /\d+호(?:\s*\/\s*\d+호)?\s*\(/.test(nm)) return nm;
    if (rn) {
      const rnWithHo = /호(\s|$)/.test(rn) || /[가-힣]/.test(rn) ? rn : `${rn}호`;
      if (nm && nm !== rn && nm !== rnWithHo) {
        if (nm.includes(rn) || nm.includes(rnWithHo)) return nm;
        return `${rnWithHo}(${nm})`;
      }
      return rnWithHo;
    }
    return sl || nm || rec.id || '';
  }

  function extractRoomNumberParts(rn) {
    if (!rn) return [];
    const clean = normalizeText(rn);
    const parts = clean
      .split(/[\/,]/)
      .map((p) => stripHoSuffix(p.trim()))
      .filter(Boolean);
    const whole = stripHoSuffix(clean);
    if (whole && !parts.includes(whole)) parts.push(whole);
    return parts;
  }

  function buildCompiledIndex(options = {}) {
    const store = global.__USW_PM_STORE__ || {};
    const rawIndex = options.searchIndex || store.searchIndex || null;
    const campusNodes = options.campusNodes || global.CAMPUS_NODES || null;
    const itData = options.itData || global.IT_COLLEGE_INDOOR_DATA || null;
    const bldgCount = rawIndex && Array.isArray(rawIndex.buildings) ? rawIndex.buildings.length : 0;
    const roomCount = rawIndex && Array.isArray(rawIndex.rooms) ? rawIndex.rooms.length : 0;
    const key = `${bldgCount}:${roomCount}:${Boolean(campusNodes)}:${Boolean(itData)}`;
    if (_compiled && _cachedKey === key) return _compiled;

    const buildingsMap = new Map();
    const buildings = [];

    if (rawIndex && Array.isArray(rawIndex.buildings)) {
      rawIndex.buildings.forEach((b) => {
        const shortName = b.shortName || shortBuildingName(b.name);
        const aliasList = Array.from(
          new Set([
            shortName,
            b.name,
            ...(BUILDING_ALIASES[b.id] || []),
          ].filter(Boolean))
        );
        const normShort = normalizeText(shortName);
        const normFull = normalizeText(b.name);
        const normAliases = Array.from(new Set(aliasList.map(normalizeText).filter(Boolean)));
        // 긴 별칭 우선 (조합 검색 시 '미래혁신관'이 '미래'보다 먼저 매칭)
        const sortedPrefixes = normAliases.slice().sort((a, b2) => b2.length - a.length);
        const entry = {
          id: b.id,
          campusId: PANEL_TO_CAMPUS_ID[b.id] || b.id,
          name: b.name,
          shortName,
          floorOrder: Array.isArray(b.floorOrder) ? b.floorOrder : [],
          mainEntranceFloor: b.mainEntranceFloor || '1F',
          hasPanelMap: true,
          normShort,
          normFull,
          normAliases,
          sortedPrefixes,
          rooms: [],
        };
        buildingsMap.set(b.id, entry);
        buildings.push(entry);
      });
    }

    // 야외 전용 건물/출입구 (본관, 정문, 후문 등 도식화 미포함 장소)도 야외 검색 지원용으로 추가
    if (campusNodes) {
      Object.values(campusNodes).forEach((node) => {
        if (!node || !node.id) return;
        if (node.type !== 'building' && node.type !== 'gate' && node.type !== 'facility') return;
        // 이미 도식화 건물에 매핑된 ID면 스킵 (dormitory -> dormitory_a 매핑 유지)
        if (buildingsMap.has(node.id)) return;
        if (node.id === 'dormitory' && buildingsMap.has('dormitory_a')) return;
        const shortName = shortBuildingName(node.name);
        const aliasList = Array.from(
          new Set([
            shortName,
            node.name,
            node.fullName || '',
            ...(BUILDING_ALIASES[node.id] || []),
            ...(Array.isArray(node.keywords) ? node.keywords : []),
          ].filter(Boolean))
        );
        const normShort = normalizeText(shortName);
        const normFull = normalizeText(node.fullName || node.name);
        const normAliases = Array.from(new Set(aliasList.map(normalizeText).filter(Boolean)));
        const sortedPrefixes = normAliases.slice().sort((a, b2) => b2.length - a.length);
        const entry = {
          id: node.id,
          campusId: node.id,
          name: node.fullName || node.name,
          shortName,
          floorOrder: [],
          mainEntranceFloor: '1F',
          hasPanelMap: false,
          outdoorOnly: true,
          category: node.category || '캠퍼스 시설',
          normShort,
          normFull,
          normAliases,
          sortedPrefixes,
          rooms: [],
        };
        buildingsMap.set(node.id, entry);
        buildings.push(entry);
      });
    }

    const allRooms = [];
    const seenRoomKeys = new Set();

    function pushRoom(bEntry, raw) {
      if (!bEntry) return;
      const displayLabel = formatRoomDisplayLabel(raw);
      if (!displayLabel) return;
      const floor = String(raw.f || raw.floor || '').toUpperCase();
      const dedupKey = `${bEntry.id}:${floor}:${raw.id || displayLabel}`;
      if (seenRoomKeys.has(dedupKey)) return;
      seenRoomKeys.add(dedupKey);

      const rn = String(raw.rn || raw.roomNumber || '').trim();
      const nm = String(raw.n || raw.name || '').trim();
      const sl = String(raw.sl || raw.shortLabel || '').trim();
      const sn = String(raw.sn || raw.subName || '').trim();
      const al = Array.isArray(raw.al || raw.aliases) ? (raw.al || raw.aliases) : [];

      // subName에 쉼표로 구분된 다중 명칭이 있으면 각각 분리 토큰으로도 등록
      const subParts = sn
        ? sn.split(',').map((p) => p.trim()).filter(Boolean)
        : [];
      const roomNumParts = extractRoomNumberParts(rn);
      const rawTokens = [
        displayLabel,
        rn,
        nm,
        sl,
        sn,
        ...subParts,
        ...al,
        ...roomNumParts,
      ].filter(Boolean);
      const normTokens = Array.from(new Set(rawTokens.map(normalizeText).filter(Boolean)));
      const normTokensNoHo = Array.from(
        new Set(normTokens.map(stripHoSuffix).filter(Boolean))
      );

      // 조합 검색용 문자열: [건물명 + 호수/대표명/보조명/별칭]
      const combinedStr = `${bEntry.normShort} ${bEntry.normFull} ${normTokens.join(' ')}`;
      const floorRank = parseFloorRank(floor);
      const sortMeta = extractRoomSortMeta(rn, nm, sl, raw.t || raw.type);

      const compiledRoom = {
        buildingId: bEntry.id,
        campusId: bEntry.campusId,
        buildingName: bEntry.name,
        buildingShortName: bEntry.shortName,
        floor,
        floorKo: formatFloorKo(floor),
        sectorId: raw.id || null,
        itNodeId: raw.itNodeId || null,
        type: raw.t || raw.type || 'classroom',
        typeLabel: SECTOR_TYPE_LABELS[raw.t || raw.type] || '실내 공간',
        roomNumber: rn,
        name: nm,
        shortLabel: sl || displayLabel,
        displayLabel,
        title: `${bEntry.shortName} ${displayLabel}`,
        subName: sn,
        aliases: al,
        roomNumParts,
        normTokens,
        normTokensNoHo,
        combinedStr,
        floorRank,
        sortGroup: sortMeta.group,
        sortNum: sortMeta.num,
      };
      bEntry.rooms.push(compiledRoom);
      allRooms.push(compiledRoom);
    }

    if (rawIndex && Array.isArray(rawIndex.rooms)) {
      rawIndex.rooms.forEach((r) => {
        const bEntry = buildingsMap.get(r.b);
        if (bEntry) pushRoom(bEntry, r);
      });
    }

    // IT대학 실내 내비게이션 전용 노드가 searchIndex에 누락된 경우 보충
    if (itData && itData.nodes && buildingsMap.has('it_college')) {
      const itEntry = buildingsMap.get('it_college');
      const existingItNums = new Set();
      itEntry.rooms.forEach((r) => {
        r.roomNumParts.forEach((p) => existingItNums.add(`${r.floor}:${p}`));
      });
      Object.values(itData.nodes).forEach((node) => {
        if (!node || node.type !== 'classroom') return;
        const numClean = stripHoSuffix(normalizeText(node.roomNumber || ''));
        if (numClean && existingItNums.has(`${node.floor}:${numClean}`)) return;
        pushRoom(itEntry, {
          f: node.floor,
          id: node.id,
          itNodeId: node.id,
          t: 'classroom',
          rn: node.roomNumber || '',
          n: node.name || '',
          sl: node.roomNumber || node.name || '',
          sn: node.dept || '',
          al: Array.isArray(node.aliases) ? node.aliases : [],
        });
      });
    }

    // 각 건물별 호실을 층·호수 오름차순으로 사전 정렬
    buildings.forEach((b) => {
      b.rooms.sort(compareRoomsAsc);
    });

    _compiled = { buildings, buildingsMap, allRooms };
    _cachedKey = key;
    return _compiled;
  }

  function compareRoomsAsc(a, b) {
    const aBase = a.floorRank >= 100 ? 1 : 0;
    const bBase = b.floorRank >= 100 ? 1 : 0;
    if (aBase !== bBase) return aBase - bBase;
    if (a.sortGroup !== b.sortGroup) return a.sortGroup - b.sortGroup;
    if (a.floorRank !== b.floorRank) return a.floorRank - b.floorRank;
    if (a.sortNum !== b.sortNum) return a.sortNum - b.sortNum;
    return String(a.displayLabel).localeCompare(String(b.displayLabel), 'ko', { numeric: true });
  }

  /**
   * 호실 단일 토큰 매칭 점수 (0 = 불일치, 높을수록 정밀 일치)
   */
  function matchRoomToken(room, normToken, tokenNoHo) {
    if (!normToken) return 0;
    const isDigits = /^(?:b)?\d{1,4}$/i.test(tokenNoHo);

    // 1) 호수 정확 일치 (예: "118" / "118호" -> 118호, "101" / "102" -> 101/102호)
    if (tokenNoHo && room.roomNumParts.includes(tokenNoHo)) return 1000;

    // 2) 별칭/대표명/보조명 정확 일치
    for (let i = 0; i < room.normTokens.length; i++) {
      const tk = room.normTokens[i];
      const tkNoHo = room.normTokensNoHo[i];
      if (tk === normToken || (tokenNoHo && tkNoHo === tokenNoHo)) return 900;
    }

    // 3) 호수 앞글자 일치 (예: "11" -> 110호~119호)
    if (isDigits && tokenNoHo) {
      for (let i = 0; i < room.roomNumParts.length; i++) {
        if (room.roomNumParts[i].startsWith(tokenNoHo)) return 750;
      }
    }

    // 4) 대표명/보조명/별칭 앞글자 일치
    for (let i = 0; i < room.normTokens.length; i++) {
      if (room.normTokens[i].startsWith(normToken)) return 620;
    }

    // 5) 대표명/보조명/별칭 부분 포함 일치
    for (let i = 0; i < room.normTokens.length; i++) {
      const tk = room.normTokens[i];
      if (tk.includes(normToken) || (tokenNoHo && tokenNoHo.length >= 2 && tk.includes(tokenNoHo))) {
        return 420;
      }
    }

    return 0;
  }

  /**
   * "건물 앞글자 + 호실/키워드" 조합 파싱 (공백 구분 및 붙여쓰기 모두 지원)
   * 예: "미래 11", "미래 110", "미래혁신관 118호", "미래혁신관 상담실", "미래110", "IT 308"
   */
  function parseComboBuildingQuery(rawQuery, buildings) {
    const trimmed = String(rawQuery || '').trim();
    const normFull = normalizeText(trimmed);
    if (!normFull) return null;

    // 1) 공백으로 분리된 첫 토큰이 건물명/별칭과 일치하거나 시작하는 경우
    const parts = trimmed.split(/\s+/);
    if (parts.length >= 2) {
      const firstNorm = normalizeText(parts[0]);
      const restRaw = parts.slice(1).join(' ').trim();
      const restNorm = normalizeText(restRaw);
      if (firstNorm && restNorm) {
        let bestB = null;
        let bestScore = -1;
        for (let i = 0; i < buildings.length; i++) {
          const b = buildings[i];
          let sc = -1;
          if (b.normShort === firstNorm || b.normFull === firstNorm || b.normAliases.includes(firstNorm)) {
            sc = 200 + firstNorm.length;
          } else if (b.normShort.startsWith(firstNorm) || b.normFull.startsWith(firstNorm)) {
            sc = 120 + firstNorm.length;
          } else if (b.normAliases.some((a) => a.startsWith(firstNorm))) {
            sc = 90 + firstNorm.length;
          }
          if (sc > bestScore) {
            bestScore = sc;
            bestB = b;
          }
        }
        if (bestB) {
          return { building: bestB, roomTokenRaw: restRaw, roomTokenNorm: restNorm, roomTokenNoHo: stripHoSuffix(restNorm) };
        }
      }
    }

    // 2) 붙여쓰기 조합 (예: "미래110", "미래혁신관118호", "미래혁신관상담실", "it310")
    let bestCombo = null;
    for (let i = 0; i < buildings.length; i++) {
      const b = buildings[i];
      for (let j = 0; j < b.sortedPrefixes.length; j++) {
        const pref = b.sortedPrefixes[j];
        if (pref.length < 2) continue;
        if (normFull.length > pref.length && normFull.startsWith(pref)) {
          const rest = normFull.slice(pref.length);
          if (!rest) continue;
          // 건물명 자체의 계속 글자(예: '미래' + '혁신관' = '미래혁신관')는 콤보가 아니라 건물명 자체!
          if (b.normShort.startsWith(normFull) || b.normFull.startsWith(normFull) || b.normAliases.some((a) => a.startsWith(normFull))) {
            continue;
          }
          if (!bestCombo || pref.length > bestCombo.prefLen) {
            bestCombo = {
              building: b,
              prefLen: pref.length,
              roomTokenRaw: rest,
              roomTokenNorm: rest,
              roomTokenNoHo: stripHoSuffix(rest),
            };
          }
        }
      }
    }
    return bestCombo;
  }

  /**
   * 통합 캠퍼스 연관 검색 실행 (야외 상단 / 실내 통합 / 실내 2단 출발·도착 공용)
   * @param {string} rawQuery
   * @param {Object} options - { includeOutdoorOnly, currentBuildingId, maxResults }
   */
  function search(rawQuery, options = {}) {
    const idx = buildCompiledIndex(options);
    const trimmed = String(rawQuery || '').trim();
    const normQ = normalizeText(trimmed);
    const normQNoHo = stripHoSuffix(normQ);
    const maxResults = Number.isFinite(options.maxResults) ? options.maxResults : 36;
    const includeOutdoorOnly = Boolean(options.includeOutdoorOnly);
    const curBldgId = options.currentBuildingId || null;

    if (!normQ) {
      return { query: '', items: [], tier1Buildings: [], tier2Rooms: [], tier3Rooms: [] };
    }

    const activeBuildings = includeOutdoorOnly
      ? idx.buildings
      : idx.buildings.filter((b) => b.hasPanelMap);

    const tier1Buildings = [];
    const tier2Rooms = [];
    const tier3Rooms = [];
    const seenBuildings = new Set();
    const seenRooms = new Set();

    // -------------------------------------------------------------------------
    // A. "건물 + 호실/키워드" 조합 쿼리 (예: "미래 11", "미래 110", "미래혁신관 상담실", "IT 308")
    // -------------------------------------------------------------------------
    const combo = parseComboBuildingQuery(trimmed, activeBuildings);
    if (combo && combo.building) {
      const b = combo.building;
      const scored = [];
      b.rooms.forEach((r) => {
        const sc = matchRoomToken(r, combo.roomTokenNorm, combo.roomTokenNoHo);
        if (sc > 0) scored.push({ room: r, score: sc });
      });
      scored.sort((a, b2) => b2.score - a.score || compareRoomsAsc(a.room, b2.room));

      // 건물 항목은 Tier 1에 포함, 필터링된 내부 호실은 Tier 2에 우선 배치
      // (단, 정확한 호실 번호 일치나 키워드 필터가 걸린 경우 건물보다 필터링된 호실을 최상단에 두고 싶은 경우에도
      //  건물명이 쿼리와 정확히 일치하지 않으므로 필터링된 호실 목록이 최상단에 오도록 배치!)
      scored.slice(0, maxResults - 1).forEach(({ room, score }) => {
        const rKey = `${room.buildingId}:${room.floor}:${room.sectorId || room.displayLabel}`;
        if (!seenRooms.has(rKey)) {
          seenRooms.add(rKey);
          tier2Rooms.push({ kind: 'room', tier: 2, score, room });
        }
      });

      // 해당 건물 자체 항목도 하단(또는 결과 없음 시 최상단)에 함께 제공
      if (!seenBuildings.has(b.id)) {
        seenBuildings.add(b.id);
        tier1Buildings.push({ kind: 'building', tier: 1, score: 500, building: b, isComboParent: true });
      }

      const comboItems = scored.length > 0
        ? [...tier2Rooms, ...tier1Buildings].slice(0, maxResults)
        : [...tier1Buildings];

      return {
        query: trimmed,
        isCombo: true,
        combo,
        items: comboItems,
        tier1Buildings,
        tier2Rooms,
        tier3Rooms,
      };
    }

    // -------------------------------------------------------------------------
    // B. Tier 1: 검색어로 시작하는 건물명 (및 앞글자 별칭)
    // -------------------------------------------------------------------------
    const bldgCandidates = [];
    activeBuildings.forEach((b) => {
      let score = 0;
      const panelBonus = b.hasPanelMap ? 30 : 0;
      if (b.normShort === normQ || b.normFull === normQ) {
        score = 1000 + panelBonus;
      } else if (b.normShort.startsWith(normQ) || b.normFull.startsWith(normQ)) {
        score = 900 + panelBonus;
      } else if (b.normAliases.some((a) => a === normQ)) {
        score = 890 + panelBonus;
      } else if (b.normAliases.some((a) => a.startsWith(normQ))) {
        score = 780 + panelBonus;
      } else if (normQ.length >= 2 && (b.normShort.includes(normQ) || b.normFull.includes(normQ))) {
        score = 520 + panelBonus;
      } else if (normQ.length >= 2 && b.normAliases.some((a) => a.includes(normQ))) {
        score = 460 + panelBonus;
      }
      if (score > 0) {
        bldgCandidates.push({ building: b, score, isPrefix: score >= 760 });
      }
    });

    bldgCandidates.sort((a, b2) => {
      if (b2.score !== a.score) return b2.score - a.score;
      // 미래혁신관/IT대학 등 대표 건물명 가독성 순
      return a.building.shortName.localeCompare(b2.building.shortName, 'ko');
    });

    // Prefix 매칭된 건물만 Tier 1 최상단으로 (포함 매칭은 별도)
    const prefixBuildings = bldgCandidates.filter((c) => c.isPrefix);
    const otherBuildings = bldgCandidates.filter((c) => !c.isPrefix);

    const orderedBuildings = [...prefixBuildings, ...otherBuildings];
    orderedBuildings.slice(0, 8).forEach(({ building, score }) => {
      seenBuildings.add(building.id);
      tier1Buildings.push({ kind: 'building', tier: 1, score, building });
    });

    // -------------------------------------------------------------------------
    // C. Tier 2: Tier 1에서 앞글자로 매칭된 건물의 내부 호실 목록 (층·호수 오름차순)
    // -------------------------------------------------------------------------
    // 예: '미' -> 미래혁신관 + 미술대학 내부 호실 / '미래' -> 미래혁신관 내부 호실 (101호 -> ... -> 118호 -> ... -> 217호)
    const tier2SourceBuildings = prefixBuildings.length > 0
      ? prefixBuildings.slice(0, 3)
      : otherBuildings.slice(0, 2);

    const remainingForRooms = Math.max(8, maxResults - tier1Buildings.length);
    const perBldgQuota =
      tier2SourceBuildings.length === 1
        ? remainingForRooms
        : tier2SourceBuildings.length === 2
        ? [Math.ceil(remainingForRooms * 0.72), Math.floor(remainingForRooms * 0.22)]
        : [Math.ceil(remainingForRooms * 0.55), Math.floor(remainingForRooms * 0.22), Math.floor(remainingForRooms * 0.15)];

    tier2SourceBuildings.forEach(({ building }, idxB) => {
      if (!building.rooms.length) return;
      const quota = Array.isArray(perBldgQuota) ? (perBldgQuota[idxB] || 4) : perBldgQuota;
      const picked = building.rooms.slice(0, quota);
      picked.forEach((room) => {
        const rKey = `${room.buildingId}:${room.floor}:${room.sectorId || room.displayLabel}`;
        if (!seenRooms.has(rKey)) {
          seenRooms.add(rKey);
          tier2Rooms.push({ kind: 'room', tier: 2, score: 700 - idxB * 20, room });
        }
      });
    });

    // -------------------------------------------------------------------------
    // D. Tier 3: 검색어가 호실 번호·대표명·보조명·별칭에 포함된 일반 호실·장소
    //    (예: '미' -> '멀티미디어실', '세미나실' / 'CT전공 사무실' / '글쓰기클리닉센터' / '가상현실' / 'CU')
    // -------------------------------------------------------------------------
    const tier3Scored = [];
    for (let i = 0; i < idx.allRooms.length; i++) {
      const room = idx.allRooms[i];
      if (!includeOutdoorOnly && !idx.buildingsMap.get(room.buildingId)?.hasPanelMap) continue;
      const rKey = `${room.buildingId}:${room.floor}:${room.sectorId || room.displayLabel}`;
      if (seenRooms.has(rKey)) continue;

      const sc = matchRoomToken(room, normQ, normQNoHo);
      if (sc > 0) {
        // 현재 보고 있는 건물 내 동점 호실 약간 가산 (단, Tier 1/2 순위는 절대 침범하지 않음)
        const curBonus = curBldgId && room.buildingId === curBldgId ? 15 : 0;
        tier3Scored.push({ room, score: sc + curBonus });
      }
    }

    tier3Scored.sort((a, b2) => b2.score - a.score || compareRoomsAsc(a.room, b2.room));

    // Tier 1·2 매칭 건물이 전혀 없을 때(예: '118', 'CT전공 사무실', '글쓰기클리닉센터', '가상현실', 'CU')는
    // Tier 3 매칭 호실이 최대 maxResults건까지 가득 채워짐!
    // Tier 1·2가 있을 때(예: '미')는 Tier 1 -> Tier 2 -> Tier 3 순으로 정렬되며
    // Tier 3도 최소 몇 건은 스크롤 하단에서 보이도록 여유 공간 확보
    const hasPrefixBuilding = prefixBuildings.length > 0;
    let finalItems = [];
    if (hasPrefixBuilding) {
      const reservedT3 = tier3Scored.length > 0 ? Math.min(4, tier3Scored.length) : 0;
      const maxT2 = Math.max(0, maxResults - tier1Buildings.length - reservedT3);
      const slicedT2 = tier2Rooms.slice(0, maxT2);
      const remainT3 = Math.max(0, maxResults - tier1Buildings.length - slicedT2.length);
      tier3Scored.slice(0, remainT3).forEach(({ room, score }) => {
        seenRooms.add(`${room.buildingId}:${room.floor}:${room.sectorId || room.displayLabel}`);
        tier3Rooms.push({ kind: 'room', tier: 3, score, room });
      });
      finalItems = [...tier1Buildings, ...slicedT2, ...tier3Rooms];
    } else {
      // 건물 앞글자 매칭이 없는 일반 호실/별칭 검색: 정확한 호실 매칭(Tier 3)이 최상단, 포함 건물 매칭은 그 뒤
      const maxT3 = Math.max(0, maxResults - tier1Buildings.length);
      tier3Scored.slice(0, maxT3).forEach(({ room, score }) => {
        seenRooms.add(`${room.buildingId}:${room.floor}:${room.sectorId || room.displayLabel}`);
        tier3Rooms.push({ kind: 'room', tier: 3, score, room });
      });
      const remainT2 = Math.max(0, maxResults - tier3Rooms.length - tier1Buildings.length);
      finalItems = [...tier3Rooms, ...tier1Buildings, ...tier2Rooms.slice(0, remainT2)];
    }

    return {
      query: trimmed,
      isCombo: false,
      items: finalItems.slice(0, maxResults),
      tier1Buildings,
      tier2Rooms,
      tier3Rooms,
    };
  }

  function invalidateCache() {
    _cachedKey = null;
    _compiled = null;
  }

  global.SuwonCampusSearch = {
    BUILDING_ALIASES,
    SECTOR_TYPE_LABELS,
    normalizeText,
    stripHoSuffix,
    shortBuildingName,
    formatFloorKo,
    formatRoomDisplayLabel,
    buildCompiledIndex,
    search,
    invalidateCache,
  };
})(window);

/**
 * 수원대학교 단일 도식화 실내 내비게이션 컨트롤러 (전 건물 23개동 통합)
 * - 도식화 지도 단일 체계: 상단 캠퍼스 전체 통합 검색창 + 도면 호실 클릭([🚩 출발]/[🏁 도착] 말풍선)
 * - 경로 생성 시 컴팩트 컨트롤 바([🪜 계단 경로] / [🛗 엘리베이터 경로] + [▶ 이동 시뮬레이션])
 * - 야외 ➔ 실내 진입 출입구 자동 출발 연동 + 타 건물 실내외 연속 경로 연결
 * - 실내 GPS 추적은 기본 OFF, [📡 실내 GPS (실험)] 토글 ON 시에만 활성화 (2단계 오차 보정 + 정지 데드밴드 보존)
 */
(function (global) {
  'use strict';

  const DEFAULT_BASE_URL = './suwon-univ-navigation-penelmap/suwon_building_maps_revised2';

  const CAMPUS_TO_PANEL_ID = {
    humanities_college: 'humanities_college',
    law_college: 'law_college',
    science_college: 'science_college',
    natural_science_hall: 'natural_science_hall',
    eng_main: 'eng_main',
    eng_building_1: 'eng_building_1',
    eng_building_2: 'eng_building_2',
    global_talent: 'global_talent',
    sports_college: 'sports_college',
    future_innovation: 'future_innovation',
    global_business: 'global_business',
    central_library: 'central_library',
    student_union: 'student_union',
    art_college: 'art_college',
    sculpture_hall: 'sculpture_hall',
    advanced_tech_inst: 'advanced_tech_inst',
    dormitory: 'dormitory_a',
    dormitory_a: 'dormitory_a',
    dormitory_b: 'dormitory_b',
    dormitory_c: 'dormitory_c',
    music_college: 'music_college',
    amaranth_hall: 'amaranth_hall',
    lecture_hall: 'lecture_hall',
    it_college: 'it_college',
  };

  const PANEL_TO_CAMPUS_ID = {
    natural_science_hall: 'science_college',
    dormitory_a: 'dormitory',
    dormitory_b: 'dormitory',
    dormitory_c: 'dormitory',
  };

  // 캠퍼스 통합 검색용 건물 별칭 테이블
  const PANEL_BUILDING_ALIASES = {
    it_college: ['it', 'it대', 'it대학', '아이티', '아이티대', '아이티대학', '지능형', '지능형sw', '컴공', '소프트웨어'],
    global_business: ['경상', '경상관', '글로벌경상', '글로벌경상관', '경상대', '경영', '경제'],
    future_innovation: ['미래', '미래관', '미래혁신', '미래혁신관', '혁신관'],
    central_library: ['중도', '도서관', '중앙도서관', '열람실'],
    student_union: ['학생회관', '학관', '학회관', '학식', '학생식당'],
    humanities_college: ['인문', '인문대', '인문대학', '인문사회', '인문사회대학'],
    law_college: ['법정', '법대', '법정대', '법정대학', '사회관'],
    science_college: ['자연', '자과', '자과대', '자연대', '자연과학', '자연과학대학', '라이프케어'],
    natural_science_hall: ['자연과학관', '자연관'],
    eng_main: ['혁신공과', '혁신공과대학', '공대본관', '공과대학'],
    eng_building_1: ['1공학', '제1공학', '제1공학관', '1공대'],
    eng_building_2: ['2공학', '제2공학', '제2공학관', '2공대'],
    global_talent: ['글로벌인재', '글로벌인재대학', '생활과학', '생활과학대학'],
    sports_college: ['체대', '체육', '체육대학', '체육관'],
    art_college: ['미대', '미술', '미술대학', '디자인앤아트'],
    sculpture_hall: ['조형', '조형관'],
    advanced_tech_inst: ['고운첨단', '첨단과학', '첨단과학기술연구원'],
    dormitory_a: ['기숙사', '고운기숙사', '기숙사a', 'a동', '생활관'],
    dormitory_b: ['기숙사b', 'b동'],
    dormitory_c: ['기숙사c', 'c동'],
    music_college: ['음대', '음악', '음악대학', '벨칸토'],
    amaranth_hall: ['복지관', '아마랜스', '아마랜스홀', '아마란스', '문화예술'],
    lecture_hall: ['종합강의동', '종강', 'ace', 'ace교육관', '에이스'],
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

  class PanelMapIndoorController {
    constructor(options = {}) {
      this.baseUrl = options.baseUrl || DEFAULT_BASE_URL;
      this.nav = options.indoorNav || null; // IT대학 단일 다익스트라·시뮬레이션 엔진
      this.onClose = options.onClose || null;
      this.onShowToast = options.onShowToast || null;
      this.onSpeak = options.onSpeak || null;
      this.onSwitchToOutdoorGuidance = options.onSwitchToOutdoorGuidance || null;
      this.onCrossBuildingOutdoorTransition = options.onCrossBuildingOutdoorTransition || null;
      this.onGetCurrentGps = options.onGetCurrentGps || null;

      this.isOpen = false;
      this.catalog = null;
      this.catalogPromise = null;
      this._buildingCache = {};
      this.curBldgMeta = null;
      this.curData = null;
      this.curFloor = null;

      // 출발/도착 및 경로 상태 (단일 ➔ 2단 검색창 동적 전환 및 [↑↓] 스왑 공용 엔드포인트 모델)
      this.startId = null;
      this.endId = null;
      this.originEndpoint = null; // { buildingId, buildingName, sectorId, floorId, sectorLabel, roomQuery, label }
      this.destEndpoint = null;
      this.activeSearchTarget = 'unified'; // 'unified' | 'start' | 'end'
      this.curRoute = null;
      this.dualPanelRoutes = { stairs: null, elevator: null };
      this.routeMode = 'elevator'; // 'stairs' | 'elevator'
      this.popoverSector = null;
      this.pendingCrossBuilding = null; // { targetPanelId, targetCampusId, targetBuildingName, roomQuery, floorId, sectorId }

      // 타 건물(22개동)용 시뮬레이션 상태
      this.panelSimTimer = null;
      this.panelSimRunning = false;
      this.panelSimPhase = 'idle'; // 'idle' | 'walking' | 'waiting_transfer' | 'arrived'
      this.panelSimPos = null; // { floor, x, y }
      this.panelSimFloors = [];
      this.panelSimFloorIdx = 0;
      this.panelSimPendingTransfer = null;

      // [요구사항 4] 실내 GPS 실험 기능 토글 (기본 OFF!)
      this.liveGpsEnabled = false;
      this.liveGpsPos = null; // { buildingId, floor, x, y, snappedTo }
      this.pendingAutoSector = null;
      this.pendingMappedXY = null;
      this._lastTickRenderAt = 0;
      this._searchSeq = 0;

      // SVG 줌/팬 및 하단 경로 슬라이드 시트 상태
      this.zoom = 1;
      this.panX = 0;
      this.panY = 0;
      this._dragState = null;
      this._pinchState = null;
      this._suppressNextClick = false;
      this.isRouteSheetCollapsed = false;
      this._routeSheetDrag = null;
      this._lastRouteKey = null;

      this.dom = {};
      this.cacheDom();
      this.bindEvents();
      this.bindSharedEngineHooks();
    }

    static resolvePanelBuildingId(campusOrPanelId) {
      if (!campusOrPanelId) return null;
      return CAMPUS_TO_PANEL_ID[campusOrPanelId] || null;
    }

    static resolveCampusBuildingId(panelId) {
      if (!panelId) return null;
      return PANEL_TO_CAMPUS_ID[panelId] || panelId;
    }

    static hasBuilding(campusOrPanelId) {
      return Boolean(PanelMapIndoorController.resolvePanelBuildingId(campusOrPanelId));
    }

    isUsingSharedEngine() {
      return Boolean(
        this.nav &&
          this.curData &&
          this.curData.buildingId === 'it_college' &&
          !this._usingPanelFallbackRoute
      );
    }

    bindSharedEngineHooks() {
      if (!this.nav) return;

      this.nav.onStateUpdated = () => {
        if (this._suppressSharedSync) return;
        if (!this.nav.isOpen && !this.nav.isSchematicViewActive && this.isOpen && this.isUsingSharedEngine()) {
          this.close({ silent: true, skipNavClose: true });
          return;
        }
        if (this.isOpen && this.isUsingSharedEngine()) {
          this.syncFromSharedEngine({ autoFollowFloor: false });
        }
      };

      this.nav.onSimTick = (meta) => {
        if (this.isOpen && this.isUsingSharedEngine()) {
          this.onSharedEngineTick(meta);
        }
      };
    }

    cacheDom() {
      this.dom.overlay = document.getElementById('panelMapOverlay');
      if (!this.dom.overlay) return;

      // 상단 헤더 & 동적 단일/2단 검색창 (+ 우측 [↑↓] 스왑 버튼)
      this.dom.backBtn = document.getElementById('pmBackBtn');
      this.dom.headerSearchArea = document.getElementById('pmHeaderSearchArea');
      this.dom.searchBox = document.getElementById('pmSearchBox');
      this.dom.searchInput = document.getElementById('pmSearchInput');
      this.dom.searchClearBtn = document.getElementById('pmSearchClearBtn');
      this.dom.dualSearchBox = document.getElementById('pmDualSearchBox');
      this.dom.startSearchInput = document.getElementById('pmStartSearchInput');
      this.dom.startClearBtn = document.getElementById('pmStartClearBtn');
      this.dom.endSearchInput = document.getElementById('pmEndSearchInput');
      this.dom.endClearBtn = document.getElementById('pmEndClearBtn');
      this.dom.swapEndpointsBtn = document.getElementById('pmSwapEndpointsBtn');
      this.dom.searchDropdown = document.getElementById('pmSearchDropdown');

      // 현재 건물명 & 층 선택 바
      this.dom.buildingBadge = document.getElementById('pmCurrentBuildingBadge');
      this.dom.floorSummary = document.getElementById('pmFloorSummary');
      this.dom.floorPills = document.getElementById('pmFloorPills');

      // 힌트 배너 & 타 건물 실내외 연결 배너
      this.dom.guideHintBanner = document.getElementById('pmGuideHintBanner');
      this.dom.guideHintText = document.getElementById('pmGuideHintText');
      this.dom.guideHintResetBtn = document.getElementById('pmGuideHintResetBtn');
      this.dom.crossBanner = document.getElementById('pmCrossBuildingBanner');
      this.dom.crossTitle = document.getElementById('pmCrossBuildingTitle');
      this.dom.crossSub = document.getElementById('pmCrossBuildingSub');
      this.dom.crossGoOutdoorBtn = document.getElementById('pmCrossGoOutdoorBtn');

      // 도면 상단 툴바 & 실내 GPS (실험) 2단계 보정 배너
      this.dom.statusText = document.getElementById('pmStatusText');
      this.dom.gpsLocateBtn = document.getElementById('pmGpsLocateBtn');
      this.dom.chkLabels = document.getElementById('pmChkLabels');
      this.dom.chkGraph = document.getElementById('pmChkGraph');
      this.dom.gpsConfirmBanner = document.getElementById('pmGpsConfirmBanner');
      this.dom.gpsConfirmStep1 = document.getElementById('pmGpsConfirmStep1');
      this.dom.gpsConfirmQuestion = document.getElementById('pmGpsConfirmQuestion');
      this.dom.gpsConfirmYesBtn = document.getElementById('pmGpsConfirmYesBtn');
      this.dom.gpsConfirmNoBtn = document.getElementById('pmGpsConfirmNoBtn');
      this.dom.gpsConfirmStep2 = document.getElementById('pmGpsConfirmStep2');
      this.dom.gpsConfirmCloseBtn = document.getElementById('pmGpsConfirmCloseBtn');
      this.dom.gpsNearbyList = document.getElementById('pmGpsNearbyList');

      // SVG 캔버스, 호실 말풍선 팝오버, 층간 이동 바, 줌 컨트롤
      this.dom.canvasWrap = document.getElementById('pmCanvasWrap');
      this.dom.svgStage = document.getElementById('pmSvgStage');
      this.dom.svgHost = document.getElementById('pmSvgHost');
      this.dom.loadingState = document.getElementById('pmLoadingState');
      this.dom.popover = document.getElementById('pmSectorPopover');
      this.dom.popoverTitle = document.getElementById('pmPopoverTitle');
      this.dom.popoverCloseBtn = document.getElementById('pmPopoverCloseBtn');
      this.dom.popoverStartBtn = document.getElementById('pmPopoverSetStartBtn');
      this.dom.popoverEndBtn = document.getElementById('pmPopoverSetEndBtn');
      this.dom.floorTransitionBar = document.getElementById('pmFloorTransitionBar');
      this.dom.floorTransitionMsg = document.getElementById('pmFloorTransitionMsg');
      this.dom.floorTransitionConfirmBtn = document.getElementById('pmFloorTransitionConfirmBtn');

      // 경로 생성 시 노출되는 슬라이드 바텀 시트 컨트롤 바
      this.dom.routeControlBar = document.getElementById('pmRouteControlBar');
      this.dom.routeSheetHandle = document.getElementById('pmRouteSheetHandle');
      this.dom.routeSheetHeader = document.getElementById('pmRouteSheetHeader');
      this.dom.routeSheetBody = document.getElementById('pmRouteSheetBody');
      this.dom.routeSummaryText = document.getElementById('pmRouteSummaryText');
      this.dom.routeMetricText = document.getElementById('pmRouteMetricText');
      this.dom.routeFloorChips = document.getElementById('pmRouteFloorChips');
      this.dom.clearRouteBtn = document.getElementById('pmClearRouteBtn');
      this.dom.transitSwitchRow = document.getElementById('pmTransitSwitchRow');
      this.dom.modeStairsBtn = document.getElementById('pmModeStairsBtn');
      this.dom.modeStairsEta = document.getElementById('pmModeStairsEta');
      this.dom.modeElevatorBtn = document.getElementById('pmModeElevatorBtn');
      this.dom.modeElevatorEta = document.getElementById('pmModeElevatorEta');
      this.dom.simToggleBtn = document.getElementById('pmSimToggleBtn');
    }

    bindEvents() {
      if (!this.dom.overlay) return;

      if (this.dom.backBtn) {
        this.dom.backBtn.addEventListener('click', () => this.close());
      }

      // 1) 상단 통합 검색창(단일) 및 동적 2단 출발·도착 검색창 이벤트
      if (this.dom.searchInput) {
        this.dom.searchInput.addEventListener('input', () => {
          this.activeSearchTarget = 'unified';
          const val = this.dom.searchInput.value;
          if (this.dom.searchClearBtn) {
            this.dom.searchClearBtn.classList.toggle('hidden', !val.trim());
          }
          this.handleUnifiedSearchInput(val, 'unified');
        });
        this.dom.searchInput.addEventListener('focus', () => {
          this.activeSearchTarget = 'unified';
          this.handleUnifiedSearchInput(this.dom.searchInput.value, 'unified');
        });
        this.dom.searchInput.addEventListener('keydown', (e) => {
          if (e.key === 'Escape') {
            this.closeSearchDropdown();
            this.dom.searchInput.blur();
          } else if (e.key === 'Enter') {
            const firstItem = this.dom.searchDropdown?.querySelector('.pm-sd-item');
            if (firstItem) {
              e.preventDefault();
              firstItem.click();
            }
          }
        });
      }

      if (this.dom.searchClearBtn) {
        this.dom.searchClearBtn.addEventListener('click', () => {
          if (this.dom.searchInput) this.dom.searchInput.value = '';
          this.dom.searchClearBtn.classList.add('hidden');
          this.closeSearchDropdown();
          this.dom.searchInput?.focus();
        });
      }

      // 1-b) 2단 출발지 입력창
      if (this.dom.startSearchInput) {
        this.dom.startSearchInput.addEventListener('focus', () => {
          this.activeSearchTarget = 'start';
          const curVal = this.dom.startSearchInput.value.trim();
          const curLabel = this.originEndpoint ? this.originEndpoint.label : '';
          if (curVal && curVal === curLabel) {
            try {
              this.dom.startSearchInput.select();
            } catch (err) {}
            this.handleUnifiedSearchInput('', 'start');
          } else {
            this.handleUnifiedSearchInput(curVal, 'start');
          }
        });
        this.dom.startSearchInput.addEventListener('input', () => {
          this.activeSearchTarget = 'start';
          const val = this.dom.startSearchInput.value;
          if (this.dom.startClearBtn) {
            this.dom.startClearBtn.classList.toggle('hidden', !val.trim());
          }
          this.handleUnifiedSearchInput(val, 'start');
        });
        this.dom.startSearchInput.addEventListener('keydown', (e) => {
          if (e.key === 'Escape') {
            this.closeSearchDropdown();
            this.dom.startSearchInput.blur();
            this.updateSearchHeaderMode({ forceSyncInputs: true });
          } else if (e.key === 'Enter') {
            const firstItem = this.dom.searchDropdown?.querySelector('.pm-sd-item');
            if (firstItem) {
              e.preventDefault();
              firstItem.click();
            }
          }
        });
      }

      if (this.dom.startClearBtn) {
        this.dom.startClearBtn.addEventListener('click', (e) => {
          e.stopPropagation();
          this.clearSingleEndpoint('start');
        });
      }

      // 1-c) 2단 도착지 입력창
      if (this.dom.endSearchInput) {
        this.dom.endSearchInput.addEventListener('focus', () => {
          this.activeSearchTarget = 'end';
          const curVal = this.dom.endSearchInput.value.trim();
          const curLabel = this.destEndpoint ? this.destEndpoint.label : '';
          if (curVal && curVal === curLabel) {
            try {
              this.dom.endSearchInput.select();
            } catch (err) {}
            this.handleUnifiedSearchInput('', 'end');
          } else {
            this.handleUnifiedSearchInput(curVal, 'end');
          }
        });
        this.dom.endSearchInput.addEventListener('input', () => {
          this.activeSearchTarget = 'end';
          const val = this.dom.endSearchInput.value;
          if (this.dom.endClearBtn) {
            this.dom.endClearBtn.classList.toggle('hidden', !val.trim());
          }
          this.handleUnifiedSearchInput(val, 'end');
        });
        this.dom.endSearchInput.addEventListener('keydown', (e) => {
          if (e.key === 'Escape') {
            this.closeSearchDropdown();
            this.dom.endSearchInput.blur();
            this.updateSearchHeaderMode({ forceSyncInputs: true });
          } else if (e.key === 'Enter') {
            const firstItem = this.dom.searchDropdown?.querySelector('.pm-sd-item');
            if (firstItem) {
              e.preventDefault();
              firstItem.click();
            }
          }
        });
      }

      if (this.dom.endClearBtn) {
        this.dom.endClearBtn.addEventListener('click', (e) => {
          e.stopPropagation();
          this.clearSingleEndpoint('end');
        });
      }

      // 1-d) 출발 ↔ 도착 전환([↑↓]) 버튼
      if (this.dom.swapEndpointsBtn) {
        this.dom.swapEndpointsBtn.addEventListener('click', (e) => {
          e.stopPropagation();
          this.swapEndpoints();
        });
      }

      // 드롭다운 및 팝오버 바깥 클릭 시 자동 닫기
      this.dom.overlay.addEventListener('click', (e) => {
        const searchContainer = this.dom.headerSearchArea || this.dom.searchBox;
        if (searchContainer && !searchContainer.contains(e.target)) {
          this.closeSearchDropdown();
          this.updateSearchHeaderMode({ forceSyncInputs: true });
        }
        if (
          this.dom.popover &&
          !this.dom.popover.classList.contains('hidden') &&
          !this.dom.popover.contains(e.target) &&
          !e.target.closest('.sector-path')
        ) {
          this.closeSectorPopover();
        }
      });

      // 2) 호실 말풍선 팝오버: [🚩 출발] / [🏁 도착] / 닫기
      if (this.dom.popoverCloseBtn) {
        this.dom.popoverCloseBtn.addEventListener('click', () => this.closeSectorPopover());
      }
      if (this.dom.popoverStartBtn) {
        this.dom.popoverStartBtn.addEventListener('click', () => {
          const sec = this.popoverSector;
          this.closeSectorPopover();
          if (sec) this.setOriginSector(sec);
        });
      }
      if (this.dom.popoverEndBtn) {
        this.dom.popoverEndBtn.addEventListener('click', () => {
          const sec = this.popoverSector;
          this.closeSectorPopover();
          if (sec) this.setDestinationSector(sec);
        });
      }

      // 3) 힌트 배너 취소 & 타 건물 야외 이동 버튼
      if (this.dom.guideHintResetBtn) {
        this.dom.guideHintResetBtn.addEventListener('click', () => this.clearSelection());
      }
      if (this.dom.crossGoOutdoorBtn) {
        this.dom.crossGoOutdoorBtn.addEventListener('click', () => this.launchPendingCrossBuildingOutdoor());
      }

      // 4) 하단 컨트롤 바: 계단/엘리베이터 스위치 + 시뮬레이션 + 경로 초기화
      if (this.dom.modeStairsBtn) {
        this.dom.modeStairsBtn.addEventListener('click', () => this.switchTransitMode('stairs'));
      }
      if (this.dom.modeElevatorBtn) {
        this.dom.modeElevatorBtn.addEventListener('click', () => this.switchTransitMode('elevator'));
      }
      if (this.dom.clearRouteBtn) {
        this.dom.clearRouteBtn.addEventListener('click', () => this.clearSelection());
      }
      if (this.dom.simToggleBtn) {
        this.dom.simToggleBtn.addEventListener('click', () => this.toggleSimulation());
      }
      if (this.dom.floorTransitionConfirmBtn) {
        this.dom.floorTransitionConfirmBtn.addEventListener('click', () => {
          if (this.isUsingSharedEngine()) {
            this.nav.completeVerticalFloorTransition();
            this.syncFromSharedEngine({ autoFollowFloor: true });
          } else {
            this.completePanelFloorTransition();
          }
        });
      }

      // 5) 도면 툴바: 호수 표시 / 복도 그래프 / [📡 실내 GPS (실험)] 토글 (기본 OFF)
      if (this.dom.chkLabels) {
        this.dom.chkLabels.addEventListener('change', () => this.renderFloor());
      }
      if (this.dom.chkGraph) {
        this.dom.chkGraph.addEventListener('change', () => this.renderFloor());
      }
      if (this.dom.gpsLocateBtn) {
        this.dom.gpsLocateBtn.addEventListener('click', () => this.toggleExperimentalIndoorGps());
      }
      if (this.dom.gpsConfirmYesBtn) {
        this.dom.gpsConfirmYesBtn.addEventListener('click', () => {
          if (this.isUsingSharedEngine()) this.nav.confirmDetectedRoomYes();
          else this.handlePmConfirmYes();
        });
      }
      if (this.dom.gpsConfirmNoBtn) {
        this.dom.gpsConfirmNoBtn.addEventListener('click', () => {
          if (this.isUsingSharedEngine()) this.nav.openNearbyCalibrationStep2();
          else this.showPmConfirmStep2();
        });
      }
      if (this.dom.gpsConfirmCloseBtn) {
        this.dom.gpsConfirmCloseBtn.addEventListener('click', () => {
          if (this.isUsingSharedEngine()) this.nav.dismissGpsConfirm();
          else this.hidePmConfirmBanner();
        });
      }

      // 6) 도면 제스처(두 손가락 핀치 줌 · 한 손가락 드래그 이동) & 하단 경로 슬라이드 바텀 시트
      this.initZoomPanGestures();
      this.initRouteSheetGestures();
    }

    /**
     * 하단 경로 바텀 시트 슬라이드(드래그/터치 접기·펼치기) 및 배경 도면 이벤트 전파 차단
     */
    initRouteSheetGestures() {
      const sheet = this.dom.routeControlBar;
      const handle = this.dom.routeSheetHandle;
      const header = this.dom.routeSheetHeader;
      if (!sheet) return;

      // 하단 시트 영역의 모든 터치/포인터/휠 이벤트가 뒤쪽 실내 도면으로 전파되지 않도록 완전 차단
      ['pointerdown', 'pointermove', 'pointerup', 'pointercancel', 'touchstart', 'touchmove', 'touchend', 'wheel'].forEach(
        (evtName) => {
          sheet.addEventListener(
            evtName,
            (e) => {
              e.stopPropagation();
            },
            { passive: true }
          );
        }
      );

      const dragTargets = [handle, header].filter(Boolean);

      const onDragStart = (e) => {
        if (e.target && e.target.closest('button')) return;
        e.stopPropagation();

        const maxOffset = this.getRouteSheetCollapseOffset();
        const baseOffset = this.isRouteSheetCollapsed ? maxOffset : 0;

        this._routeSheetDrag = {
          pointerId: e.pointerId,
          startY: e.clientY,
          currentY: baseOffset,
          baseOffset,
          maxOffset,
          moved: false,
          targetEl: e.currentTarget,
        };

        try {
          e.currentTarget.setPointerCapture(e.pointerId);
        } catch (err) {}
      };

      const onDragMove = (e) => {
        const drag = this._routeSheetDrag;
        if (!drag || drag.pointerId !== e.pointerId) return;
        e.stopPropagation();

        const dy = e.clientY - drag.startY;
        if (!drag.moved && Math.abs(dy) >= 6) {
          drag.moved = true;
          sheet.classList.add('is-dragging');
        }
        if (drag.moved) {
          const nextY = Math.max(0, Math.min(drag.maxOffset, drag.baseOffset + dy));
          drag.currentY = nextY;
          sheet.style.transform = `translateY(${nextY.toFixed(1)}px)`;
        }
      };

      const onDragEnd = (e) => {
        const drag = this._routeSheetDrag;
        if (!drag || drag.pointerId !== e.pointerId) return;
        e.stopPropagation();

        this._routeSheetDrag = null;
        this._lastSheetPointerToggleAt = Date.now();
        sheet.classList.remove('is-dragging');

        try {
          if (drag.targetEl && drag.targetEl.hasPointerCapture && drag.targetEl.hasPointerCapture(e.pointerId)) {
            drag.targetEl.releasePointerCapture(e.pointerId);
          }
        } catch (err) {}

        if (!drag.moved) {
          // 단순 탭: 접기 ↔ 펼치기 토글
          this.setRouteSheetCollapsed(!this.isRouteSheetCollapsed);
          return;
        }

        const dy = e.clientY - drag.startY;
        const threshold = Math.min(32, Math.max(20, drag.maxOffset * 0.22));
        if (!this.isRouteSheetCollapsed) {
          const shouldCollapse = dy > threshold || drag.currentY > drag.maxOffset * 0.4;
          this.setRouteSheetCollapsed(shouldCollapse);
        } else {
          const shouldExpand = dy < -threshold || drag.currentY < drag.maxOffset * 0.6;
          this.setRouteSheetCollapsed(!shouldExpand);
        }
      };

      dragTargets.forEach((el) => {
        el.addEventListener('pointerdown', onDragStart);
        el.addEventListener('pointermove', onDragMove);
        el.addEventListener('pointerup', onDragEnd);
        el.addEventListener('pointercancel', onDragEnd);
        el.addEventListener('click', (e) => {
          if (e.target && e.target.closest('button')) return;
          e.stopPropagation();
          if (Date.now() - (this._lastSheetPointerToggleAt || 0) < 350) return;
          this.setRouteSheetCollapsed(!this.isRouteSheetCollapsed);
        });
        el.addEventListener(
          'touchmove',
          (e) => {
            if (this._routeSheetDrag) {
              e.preventDefault();
            }
            e.stopPropagation();
          },
          { passive: false }
        );
      });

      if (handle) {
        handle.addEventListener('keydown', (e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            this.setRouteSheetCollapsed(!this.isRouteSheetCollapsed);
          }
        });
      }

      global.addEventListener('resize', () => {
        if (this.isOpen && this.isRouteSheetCollapsed && this.dom.routeControlBar && !this.dom.routeControlBar.classList.contains('hidden')) {
          this.setRouteSheetCollapsed(true, { immediate: true });
        }
      });
    }

    getRouteSheetCollapseOffset() {
      const sheet = this.dom.routeControlBar;
      const body = this.dom.routeSheetBody;
      if (!sheet || !body) return 110;
      const bodyHeight = body.offsetHeight || 0;
      if (bodyHeight > 0) {
        return Math.max(44, bodyHeight + 10);
      }
      return Math.max(44, sheet.offsetHeight - 58);
    }

    setRouteSheetCollapsed(collapsed, options = {}) {
      const sheet = this.dom.routeControlBar;
      if (!sheet) return;

      this.isRouteSheetCollapsed = Boolean(collapsed);
      sheet.classList.toggle('is-collapsed', this.isRouteSheetCollapsed);

      if (this.dom.routeSheetHandle) {
        this.dom.routeSheetHandle.setAttribute('aria-expanded', String(!this.isRouteSheetCollapsed));
      }

      if (options.immediate) {
        sheet.classList.add('is-dragging');
      }

      const targetY = this.isRouteSheetCollapsed ? this.getRouteSheetCollapseOffset() : 0;
      sheet.style.transform = `translateY(${targetY.toFixed(1)}px)`;

      if (options.immediate) {
        void sheet.offsetHeight;
        sheet.classList.remove('is-dragging');
      }
    }

    initZoomPanGestures() {
      const wrap = this.dom.canvasWrap;
      if (!wrap) return;

      wrap.addEventListener(
        'wheel',
        (e) => {
          e.preventDefault();
          const factor = e.deltaY < 0 ? 1.15 : 0.87;
          this.setZoom(this.zoom * factor);
        },
        { passive: false }
      );

      wrap.addEventListener('pointerdown', (e) => {
        if (e.target.closest('button') || e.target.closest('.pm-sector-popover')) return;
        this._dragState = {
          pointerId: e.pointerId,
          startX: e.clientX,
          startY: e.clientY,
          originPanX: this.panX,
          originPanY: this.panY,
          moved: false,
        };
      });

      wrap.addEventListener('pointermove', (e) => {
        if (!this._dragState || this._dragState.pointerId !== e.pointerId) return;
        const dx = e.clientX - this._dragState.startX;
        const dy = e.clientY - this._dragState.startY;
        if (Math.hypot(dx, dy) > 6) {
          this._dragState.moved = true;
          this.closeSectorPopover();
          this.panX = this._dragState.originPanX + dx;
          this.panY = this._dragState.originPanY + dy;
          this.applyViewTransform();
        }
      });

      const endPointer = (e) => {
        if (this._dragState && this._dragState.pointerId === e.pointerId) {
          if (this._dragState.moved) {
            this._suppressNextClick = true;
            setTimeout(() => {
              this._suppressNextClick = false;
            }, 80);
          }
          this._dragState = null;
        }
      };

      wrap.addEventListener('pointerup', endPointer);
      wrap.addEventListener('pointercancel', endPointer);

      wrap.addEventListener(
        'touchstart',
        (e) => {
          if (e.touches.length === 2) {
            const d = Math.hypot(
              e.touches[0].clientX - e.touches[1].clientX,
              e.touches[0].clientY - e.touches[1].clientY
            );
            this._pinchState = { startDist: d, startZoom: this.zoom };
            this._dragState = null;
            this.closeSectorPopover();
          }
        },
        { passive: true }
      );

      wrap.addEventListener(
        'touchmove',
        (e) => {
          if (e.touches.length === 2 && this._pinchState) {
            e.preventDefault();
            const d = Math.hypot(
              e.touches[0].clientX - e.touches[1].clientX,
              e.touches[0].clientY - e.touches[1].clientY
            );
            if (this._pinchState.startDist > 0) {
              this.setZoom(this._pinchState.startZoom * (d / this._pinchState.startDist));
            }
          }
        },
        { passive: false }
      );

      wrap.addEventListener('touchend', (e) => {
        if (e.touches.length < 2) this._pinchState = null;
      });
    }

    setZoom(nextZoom) {
      this.zoom = Math.max(0.75, Math.min(4.2, nextZoom));
      if (this.zoom <= 1.01) {
        this.panX = 0;
        this.panY = 0;
      }
      this.applyViewTransform();
    }

    resetViewTransform() {
      this.zoom = 1;
      this.panX = 0;
      this.panY = 0;
      this.applyViewTransform();
    }

    applyViewTransform() {
      if (!this.dom.svgStage) return;
      this.dom.svgStage.style.transform = `translate3d(${this.panX}px, ${this.panY}px, 0) scale(${this.zoom})`;
    }

    // =========================================================================
    // 데이터 로드 (HTTP fetch + file:/// 스크립트 폴백)
    // =========================================================================
    loadScriptData(jsRelPath, regKey) {
      const store = (global.__USW_PM_STORE__ = global.__USW_PM_STORE__ || {});
      if (store[regKey]) return Promise.resolve(store[regKey]);

      global.__USW_PM_REGISTER__ =
        global.__USW_PM_REGISTER__ ||
        function (k, v) {
          (global.__USW_PM_STORE__ = global.__USW_PM_STORE__ || {})[k] = v;
        };

      return new Promise((resolve, reject) => {
        const script = document.createElement('script');
        const url = `${this.baseUrl.replace(/\/+$/, '')}/${jsRelPath}`;
        let settled = false;
        const timer = setTimeout(() => {
          if (settled) return;
          settled = true;
          reject(new Error(`스크립트 로드 시간 초과: ${jsRelPath}`));
        }, 12000);

        script.src = url;
        script.async = true;
        script.onload = () => {
          clearTimeout(timer);
          if (settled) return;
          settled = true;
          const loaded = global.__USW_PM_STORE__ && global.__USW_PM_STORE__[regKey];
          if (loaded) resolve(loaded);
          else reject(new Error(`데이터 등록 확인 실패: ${regKey}`));
        };
        script.onerror = () => {
          clearTimeout(timer);
          if (settled) return;
          settled = true;
          reject(new Error(`도면 데이터 파일(${jsRelPath})을 찾을 수 없습니다.`));
        };
        document.head.appendChild(script);
      });
    }

    async loadDataWithFallback(jsonRelPath, jsRelPath, regKey) {
      const isFileProto =
        typeof window !== 'undefined' &&
        window.location &&
        window.location.protocol === 'file:';

      if (isFileProto) {
        return this.loadScriptData(jsRelPath, regKey);
      }

      const jsonUrl = `${this.baseUrl.replace(/\/+$/, '')}/${jsonRelPath}`;
      try {
        const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
        const timer = controller ? setTimeout(() => controller.abort(), 12000) : null;
        const res = await fetch(jsonUrl, controller ? { signal: controller.signal } : undefined);
        if (timer) clearTimeout(timer);
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return await res.json();
      } catch (fetchErr) {
        return this.loadScriptData(jsRelPath, regKey);
      }
    }

    async ensureCatalog() {
      if (this.catalog) return this.catalog;
      if (!global.SuwonBuildingMap) {
        throw new Error('SuwonBuildingMap 라이브러리가 로드되지 않았습니다.');
      }
      if (!this.catalogPromise) {
        this.catalogPromise = this.loadDataWithFallback('catalog.json', 'catalog.js', 'catalog')
          .then((cat) => {
            this.catalog = cat;
            return cat;
          })
          .catch((err) => {
            this.catalogPromise = null;
            throw err;
          });
      }
      return this.catalogPromise;
    }

    async loadBuildingDataById(panelId) {
      await this.ensureCatalog();
      const meta = this.catalog.buildings.find((b) => b.id === panelId || b.dir === panelId);
      if (!meta) return null;
      if (this._buildingCache[meta.id]) return this._buildingCache[meta.id];
      const data = await this.loadDataWithFallback(
        meta.dataPath,
        `${meta.dir}/data.js`,
        `bldg:${meta.dir}`
      );
      this._buildingCache[meta.id] = data;
      return data;
    }

    renderLoadError(message, retryCallback) {
      if (this.dom.statusText) this.dom.statusText.textContent = '도면 로드 실패';
      if (!this.dom.svgHost) return;
      this.dom.svgHost.innerHTML = `
        <div style="height:100%;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:12px;padding:24px;text-align:center;color:#334155;">
          <div style="font-size:32px;">🗺️</div>
          <strong style="font-size:15px;color:#0f172a;">실내 도면 데이터를 불러오지 못했습니다</strong>
          <p style="font-size:12.5px;color:#64748b;max-width:340px;line-height:1.5;">${this.escapeHtml(message || '네트워크 또는 도면 데이터 경로를 확인해 주세요.')}</p>
          <button type="button" id="pmRetryLoadBtn" class="pm-btn-primary" style="padding:9px 18px;">다시 시도</button>
        </div>
      `;
      const retryBtn = this.dom.svgHost.querySelector('#pmRetryLoadBtn');
      if (retryBtn && typeof retryCallback === 'function') {
        retryBtn.addEventListener('click', retryCallback);
      }
    }

    setLoading(isLoading) {
      if (this.dom.loadingState) {
        this.dom.loadingState.classList.toggle('hidden', !isLoading);
      }
    }

    // =========================================================================
    // 열기 / 닫기 / 건물 전환 (실내 GPS 기본 OFF · 호수 표시 기본 ON)
    // =========================================================================
    async openFromIndoorNav(options = {}) {
      if (!this.dom.overlay || !this.nav) return false;

      if (options.browseOnly) {
        this.nav.dualRoutes = { elevator: null, stairs: null };
      } else if (!this.nav.dualRoutes || (!this.nav.dualRoutes.elevator && !this.nav.dualRoutes.stairs)) {
        this.nav.recalculateAndRender({ resetFloorToStart: true });
      }

      this.stopPanelSimulation();
      this._usingPanelFallbackRoute = false;
      this.isOpen = true;
      this.nav.isOpen = true;
      this.nav.isSchematicViewActive = true;

      // [요구사항 4] 실내 GPS 자동 추적은 기본 OFF! 사용자가 [📡 실내 GPS (실험)]을 켤 때만 활성
      this.liveGpsEnabled = Boolean(options.enableExperimentalGps);
      this.nav.isRealGpsNavigating = this.liveGpsEnabled;
      this.updateGpsToggleBtnUI();
      this.hidePmConfirmBanner();
      this.closeSectorPopover();
      this.closeSearchDropdown();
      this.pendingCrossBuilding = null;
      this.updateCrossBuildingBanner();

      // [요구사항 3] 호수 표시 기본 ON
      if (this.dom.chkLabels) this.dom.chkLabels.checked = true;
      if (this.dom.searchInput) this.dom.searchInput.value = '';
      if (this.dom.searchClearBtn) this.dom.searchClearBtn.classList.add('hidden');

      this.dom.overlay.classList.remove('hidden');

      const activeRoute = this.nav.getActiveRoute();
      const targetFloor =
        options.floorId ||
        (activeRoute && activeRoute.startNode && activeRoute.startNode.floor) ||
        this.nav.currentFloor ||
        '1F';

      if (this.curData && this.curData.buildingId === 'it_college') {
        this.curFloor = targetFloor;
        if (options.browseOnly) {
          this.startId = null;
          this.endId = null;
          this.originEndpoint = null;
          this.destEndpoint = null;
          this.curRoute = null;
          if (options.roomQuery) {
            const matched = this.findSectorInBuilding(this.curData, options.roomQuery, options.floorId);
            if (matched) {
              this.endId = matched.id;
              this.curFloor = matched.floor;
            }
          }
          this.updateSearchHeaderMode({ forceSyncInputs: true });
          this.updateGuideHintBanner();
          this.updateRouteControlBarUI();
          this.renderFloor();
        } else {
          this.syncFromSharedEngine({ autoFollowFloor: true });
        }
        if (global.lucide) global.lucide.createIcons();
        return true;
      }

      this.setLoading(true);
      try {
        await this.ensureCatalog();
        await this.selectBuilding('it_college', {
          floorId: targetFloor,
          roomQuery: options.roomQuery || null,
          fromSharedEngine: true,
          browseOnly: Boolean(options.browseOnly),
        });
        if (global.lucide) global.lucide.createIcons();
        return true;
      } catch (err) {
        console.error('[PanelMapIndoor] openFromIndoorNav failed:', err);
        this.setLoading(false);
        this.renderLoadError(err.message, () => this.openFromIndoorNav(options));
        return false;
      }
    }

    async open(options = {}) {
      if (!this.dom.overlay) return false;
      const requestedId = options.buildingId || 'it_college';
      const panelBuildingId =
        PanelMapIndoorController.resolvePanelBuildingId(requestedId) || requestedId;

      if (panelBuildingId === 'it_college' && this.nav && options.fromSharedEngine) {
        return this.openFromIndoorNav(options);
      }

      this.stopPanelSimulation();
      this._usingPanelFallbackRoute = false;
      this.isOpen = true;
      this.liveGpsEnabled = false;
      this.liveGpsPos = null;
      if (this.nav) this.nav.isRealGpsNavigating = false;
      this.updateGpsToggleBtnUI();
      this.hidePmConfirmBanner();
      this.closeSectorPopover();
      this.closeSearchDropdown();
      this.pendingCrossBuilding = null;
      this.updateCrossBuildingBanner();

      if (this.dom.chkLabels) this.dom.chkLabels.checked = true;
      if (this.dom.searchInput) this.dom.searchInput.value = '';
      if (this.dom.searchClearBtn) this.dom.searchClearBtn.classList.add('hidden');

      this.dom.overlay.classList.remove('hidden');
      this.setLoading(true);

      try {
        await this.ensureCatalog();
        const exists = this.catalog.buildings.some((b) => b.id === panelBuildingId);
        const finalId = exists ? panelBuildingId : this.catalog.buildings[0].id;
        await this.selectBuilding(finalId, {
          roomQuery: options.roomQuery || null,
          floorId: options.floorId || null,
          entranceId: options.entranceId || null,
          approachLat: options.approachLat,
          approachLng: options.approachLng,
          autoStartEntranceRoute: Boolean(options.autoStartEntranceRoute),
          browseOnly: Boolean(options.browseOnly),
        });
        if (global.lucide) global.lucide.createIcons();
        return true;
      } catch (err) {
        console.error('[PanelMapIndoor] open failed:', err);
        this.setLoading(false);
        this.renderLoadError(err.message, () => this.open(options));
        this.notify(`도식화 실내지도를 불러오지 못했습니다: ${err.message}`);
        return false;
      }
    }

    close(options = {}) {
      if (!this.dom.overlay) return;
      const wasShared = this.isUsingSharedEngine();
      this.stopPanelSimulation();
      this.closeSectorPopover();
      this.closeSearchDropdown();
      this.hidePmConfirmBanner();
      this.liveGpsEnabled = false;
      this.updateGpsToggleBtnUI();
      this.isOpen = false;
      this.dom.overlay.classList.add('hidden');
      if (wasShared && this.nav && !options.skipNavClose) {
        this.nav.close();
      }
      if (!options.silent && typeof this.onClose === 'function') {
        this.onClose();
      }
    }

    async selectBuilding(bId, options = {}) {
      if (!this.catalog || !global.SuwonBuildingMap) return;
      this.curBldgMeta =
        this.catalog.buildings.find((b) => b.id === bId || b.dir === bId) || null;
      if (!this.curBldgMeta) return;

      this.stopPanelSimulation();
      this.closeSectorPopover();
      this.hidePmConfirmBanner();
      this.pendingCrossBuilding = null;
      this.updateCrossBuildingBanner();
      this.setLoading(true);

      try {
        const data = await this.loadBuildingDataById(this.curBldgMeta.id);
        this.curData = data;
        this._usingPanelFallbackRoute = false;
        this.startId = null;
        this.endId = null;
        if (!options.preserveEndpoints) {
          this.originEndpoint = null;
          this.destEndpoint = null;
        }
        this.curRoute = null;
        this.dualPanelRoutes = { stairs: null, elevator: null };
        this.resetViewTransform();

        if (this.nav) {
          this.nav.isSchematicViewActive = Boolean(this.isOpen && data.buildingId === 'it_college');
        }
        if (this.dom.buildingBadge) {
          this.dom.buildingBadge.textContent = `🏢 ${data.name}`;
        }
        if (this.dom.searchInput) {
          this.dom.searchInput.placeholder = `${this.getShortBuildingName(data.name)} · 건물·강의실 통합 검색 (예: 301호, 경상관 205호)`;
        }

        const fids = global.SuwonBuildingMap.getFloorIds(data);
        let initialFloor = this.getMainEntranceFloor(data);
        if (options.floorId && fids.includes(String(options.floorId).toUpperCase())) {
          initialFloor = String(options.floorId).toUpperCase();
        }

        // A. IT대학: IndoorNavigator 단일 엔진과 연동
        if (this.nav && data.buildingId === 'it_college') {
          if (options.browseOnly) {
            // 출발지 없는 단순 열람 모드: 호실 클릭으로 자유롭게 출발/도착 지정 (단일 검색창 유지)
            this.curFloor = initialFloor;
            let matched = null;
            if (options.roomQuery) {
              matched = this.findSectorInBuilding(data, options.roomQuery, options.floorId);
              if (matched) {
                this.endId = matched.id;
                this.curFloor = matched.floor;
              }
            }
            this.renderFloorPills(fids);
            this.updateSearchHeaderMode({ forceSyncInputs: true });
            this.updateRouteControlBarUI();
            this.updateGuideHintBanner();
            this.renderFloor();
            return;
          }

          if (!this.nav.dualRoutes || (!this.nav.dualRoutes.elevator && !this.nav.dualRoutes.stairs)) {
            this.nav.recalculateAndRender({ resetFloorToStart: true });
          }
          if (options.entranceId && this.nav.getEntranceById(options.entranceId)) {
            this.nav.directionMode = 'enter';
            this.nav.customOriginNodeId = null;
            this.nav.selectEntrance(options.entranceId, { speak: false });
          }
          if (options.roomQuery && !options.fromSharedEngine) {
            const normQ = String(options.roomQuery).replace(/호$/, '').trim();
            const navMatch = Object.values(this.nav.data.nodes).find(
              (n) => n.type === 'classroom' && String(n.roomNumber || '').replace(/호$/, '') === normQ
            );
            if (navMatch) {
              this.nav.setDestinationRoom(navMatch.id, { speak: false, resetFloorToStart: false });
            }
          }
          this.curFloor =
            (options.floorId && fids.includes(String(options.floorId).toUpperCase())
              ? String(options.floorId).toUpperCase()
              : null) ||
            (this.nav.getActiveRoute()?.startNode?.floor) ||
            this.nav.currentFloor ||
            initialFloor;

          this.renderFloorPills(fids);
          this.syncFromSharedEngine({ autoFollowFloor: Boolean(options.fromSharedEngine) });
          return;
        }

        // B. 전 건물(22개동): 검색 호실 강조 및 야외 진입 출입구 자동 출발 매칭
        let matchedTarget = null;
        if (options.roomQuery) {
          matchedTarget = this.findSectorInBuilding(data, options.roomQuery, options.floorId);
          if (matchedTarget) {
            this.endId = matchedTarget.id;
            initialFloor = matchedTarget.floor;
          }
        }

        let matchedEntrance = null;
        if (options.autoStartEntranceRoute) {
          matchedEntrance =
            (options.entranceId && global.SuwonBuildingMap.findSector(data, options.entranceId)) ||
            this.getFixedMainEntranceSector(data) ||
            this.findNearestEntranceSector(data, options.approachLat, options.approachLng);
          if (matchedEntrance) {
            this.startId = matchedEntrance.id;
            this.originEndpoint = this.makeEndpointFromSector(data, matchedEntrance);
            initialFloor = matchedEntrance.floor;
          }
          if (matchedTarget) {
            this.destEndpoint = this.makeEndpointFromSector(data, matchedTarget);
          }
        }

        this.curFloor = initialFloor;
        this.renderFloorPills(fids);
        this.updateSearchHeaderMode({ forceSyncInputs: true });

        if (this.startId && this.endId && this.startId !== this.endId) {
          this.computePanelDualRoutesAndRender();
          this.notify(`🚪 [${matchedEntrance.floor}] ${this.formatSectorLabel(matchedEntrance)}에서 목적지까지 실내 경로를 안내합니다.`);
        } else {
          this.updateRouteControlBarUI();
          this.updateGuideHintBanner();
          this.renderFloor();
          if (matchedEntrance) {
            const floorHintText = options.floorId ? ` ${options.floorId} 도면에서 도착할 호실을 선택하세요.` : '';
            this.notify(`🚪 진입 출입구 [${matchedEntrance.floor}] ${this.formatSectorLabel(matchedEntrance)}가 출발지로 자동 설정되었습니다.${floorHintText}`);
          } else if (matchedTarget) {
            this.notify(`📍 [${matchedTarget.floor}] ${this.formatSectorLabel(matchedTarget)} 위치를 표시했습니다.`);
          }
        }
      } catch (err) {
        console.error('[PanelMapIndoor] selectBuilding error:', err);
        this.renderLoadError(err.message, () => this.selectBuilding(bId, options));
        this.notify(`건물 도면 로드 실패: ${err.message}`);
      } finally {
        this.setLoading(false);
      }
    }

    matchesRoomNumberToken(roomNumber, normToken) {
      if (!roomNumber || !normToken) return false;
      const clean = String(roomNumber).toLowerCase().replace(/\s+/g, '');
      const target = String(normToken).toLowerCase().replace(/\s+/g, '').replace(/호$/, '');
      if (!target) return false;
      if (clean.replace(/호$/, '') === target) return true;
      return clean
        .split(/[\/,]/)
        .map((p) => p.replace(/호$/, '').trim())
        .some((p) => p === target);
    }

    findSectorInBuilding(data, query, preferredFloor = null) {
      if (!data || !query) return null;
      const rawNorm = String(query).toLowerCase().replace(/\s+/g, '');
      const normQ = rawNorm.replace(/호$/, '');
      const leadingNumMatch = rawNorm.match(/^([b]?\d{2,4})호(?:\s*\/\s*\d+호)?\s*\(/i);
      const leadingNum = leadingNumMatch ? leadingNumMatch[1] : null;
      const desiredFloor = preferredFloor ? String(preferredFloor).toUpperCase() : null;
      const allSectors = global.SuwonBuildingMap.listSectors(data, null, { excludeVoids: true });

      let found =
        allSectors.find(
          (s) =>
            (!desiredFloor || s.floor === desiredFloor) &&
            (this.matchesRoomNumberToken(s.roomNumber, normQ) ||
              (leadingNum && this.matchesRoomNumberToken(s.roomNumber, leadingNum)))
        ) ||
        allSectors.find(
          (s) =>
            this.matchesRoomNumberToken(s.roomNumber, normQ) ||
            (leadingNum && this.matchesRoomNumberToken(s.roomNumber, leadingNum))
        ) ||
        allSectors.find((s) => {
          const n1 = String(s.name || '').toLowerCase().replace(/\s+/g, '');
          const n2 = String(s.shortLabel || '').toLowerCase().replace(/\s+/g, '');
          return (n1 && n1 === rawNorm) || (n2 && n2 === rawNorm);
        }) ||
        null;

      if (!found && desiredFloor) {
        const flSecs = global.SuwonBuildingMap.listSectors(data, desiredFloor, { excludeVoids: true });
        found =
          flSecs.find((s) => {
            const nm1 = String(s.name || '').toLowerCase().replace(/\s+/g, '');
            const nm2 = String(s.shortLabel || '').toLowerCase().replace(/\s+/g, '');
            const matchField = (txt) => txt && txt.includes(normQ) && !txt.includes('공간' + normQ);
            return matchField(nm1) || matchField(nm2);
          }) || null;
      } else if (!found) {
        found = global.SuwonBuildingMap.findSector(data, query);
      }
      return found;
    }

    getMainEntranceFloor(data) {
      if (!data || !global.SuwonBuildingMap) return '1F';
      const fids = global.SuwonBuildingMap.getFloorIds(data);
      const preferred = data.mainEntranceFloor && String(data.mainEntranceFloor).toUpperCase();
      if (preferred && fids.includes(preferred)) return preferred;
      return fids.includes('1F') ? '1F' : fids[0];
    }

    getFixedMainEntranceSector(data, excludeSectorId = null) {
      if (!data || data.buildingId !== 'future_innovation') return null;
      if (excludeSectorId === '2F_ent_d2') return null;
      const allSectors = global.SuwonBuildingMap.listSectors(data, null, { excludeVoids: true });
      return (
        allSectors.find((s) => s.id === '2F_ent_d2') ||
        allSectors.find(
          (s) =>
            s.type === 'entrance' &&
            s.floor === '2F' &&
            /주출입구/.test(`${s.shortLabel || ''} ${s.name || ''}`)
        ) ||
        null
      );
    }

    findNearestEntranceSector(data, approachLat, approachLng, excludeSectorId = null) {
      if (!data) return null;
      // 미래혁신관은 외부 접근 방향과 무관하게 항상 2F 주출입구(2F_ent_d2)로 단일 진입 고정
      const fixedMain = this.getFixedMainEntranceSector(data, excludeSectorId);
      if (fixedMain) return fixedMain;

      const allSectors = global.SuwonBuildingMap.listSectors(data, null, { excludeVoids: true });
      const groundFloor = this.getMainEntranceFloor(data);
      const isMainEntranceSector = (sec) =>
        Boolean(sec) &&
        sec.type === 'entrance' &&
        /주출입구/.test(`${sec.shortLabel || ''} ${sec.name || ''}`);

      const filterExcluded = (list) =>
        excludeSectorId ? list.filter((s) => s.id !== excludeSectorId) : list;

      let pool = filterExcluded(
        allSectors.filter((s) => s.type === 'entrance' && s.corridorNodeId && s.center)
      );
      if (!pool.length) {
        pool = filterExcluded(
          allSectors.filter(
            (s) =>
              s.floor === groundFloor &&
              s.corridorNodeId &&
              s.center &&
              /출입구|로비|현관|안내|정문|입구|홀/i.test(String(s.name || ''))
          )
        );
      }
      if (!pool.length) {
        pool = filterExcluded(
          allSectors.filter(
            (s) =>
              s.floor === groundFloor &&
              s.corridorNodeId &&
              s.center &&
              s.type !== 'stairs' &&
              s.type !== 'elevator' &&
              s.type !== 'restroom_men' &&
              s.type !== 'restroom_women'
          )
        );
      }
      if (!pool.length) {
        pool = allSectors.filter((s) => s.floor === groundFloor && s.corridorNodeId && s.center);
      }
      if (!pool.length) return null;

      if (!Number.isFinite(approachLat) || !Number.isFinite(approachLng) || !global.IndoorGpsEngine) {
        // 접근 GPS가 없는 경우 주출입구 층(mainEntranceFloor, 예: 미래혁신관 2F)의 주출입구 우선
        const groundPool = pool.filter((s) => s.floor === groundFloor);
        const preferredPool = groundPool.length ? groundPool : pool;
        const explicitMain = preferredPool.find((s) => isMainEntranceSector(s));
        if (explicitMain) return explicitMain;

        const gFl = global.SuwonBuildingMap.getFloor(data, groundFloor);
        if (gFl && global.IndoorGpsEngine) {
          const b = global.IndoorGpsEngine.getFloorShellBounds(gFl);
          const frontX = (b.minX + b.maxX) / 2;
          const frontY = b.maxY;
          let best = preferredPool[0];
          let bestD = Infinity;
          preferredPool.forEach((sec) => {
            const bonus = sec.type === 'entrance' ? 0.5 : 1.0;
            const d = Math.hypot(sec.center[0] - frontX, sec.center[1] - frontY) * bonus;
            if (d < bestD) {
              bestD = d;
              best = sec;
            }
          });
          return best;
        }
        return preferredPool[0];
      }

      let best = pool[0];
      let bestDist = Infinity;
      pool.forEach((sec) => {
        const fl = global.SuwonBuildingMap.getFloor(data, sec.floor);
        if (!fl) return;
        const mapped = global.IndoorGpsEngine.gpsToPanelSvgXY(data.buildingId, fl, approachLat, approachLng);
        const floorFactor = sec.floor === groundFloor ? 0.85 : 1.0;
        const mainFactor = isMainEntranceSector(sec) ? 0.95 : 1.0;
        const d = Math.hypot(sec.center[0] - mapped.x, sec.center[1] - mapped.y) * floorFactor * mainFactor;
        if (d < bestDist) {
          bestDist = d;
          best = sec;
        }
      });
      return best;
    }

    // =========================================================================
    // [요구사항 1] 동적 단일 ➔ 2단 출발·도착 검색창 & [↑↓] 전환 엔진
    // =========================================================================
    getShortBuildingName(rawName) {
      return String(rawName || '')
        .replace(/\s*\([^)]*\)\s*/g, '')
        .trim();
    }

    makeEndpointFromSector(data, sec, fallbackLabel = '') {
      if (!data) return null;
      const shortBldg = this.getShortBuildingName(data.name);
      if (!sec) {
        return {
          buildingId: data.buildingId,
          buildingName: data.name,
          sectorId: null,
          floorId: null,
          sectorLabel: fallbackLabel || '',
          roomQuery: fallbackLabel || null,
          label: fallbackLabel ? `${shortBldg} ${fallbackLabel}` : shortBldg,
        };
      }
      const secLbl = this.formatSectorLabel(sec);
      const fl = sec.floor || '';
      const cleanSecLbl = secLbl.startsWith(fl + ' ') ? secLbl.slice(fl.length + 1) : secLbl;
      return {
        buildingId: data.buildingId,
        buildingName: data.name,
        sectorId: sec.id,
        floorId: fl,
        sectorLabel: cleanSecLbl,
        roomQuery: cleanSecLbl || sec.roomNumber,
        label: `${shortBldg} ${fl ? fl + ' ' : ''}${cleanSecLbl}`.trim(),
      };
    }

    makeEndpointFromBuildingMeta(buildingId, buildingName, opts = {}) {
      const shortBldg = this.getShortBuildingName(buildingName || buildingId);
      const fl = opts.floorId ? String(opts.floorId).toUpperCase() : null;
      const rq = opts.roomQuery ? String(opts.roomQuery).trim() : null;
      const parts = [shortBldg];
      if (fl && (!rq || !rq.toUpperCase().startsWith(fl))) parts.push(fl);
      if (rq) parts.push(rq);
      return {
        buildingId,
        buildingName: buildingName || buildingId,
        sectorId: opts.sectorId || null,
        floorId: fl,
        sectorLabel: rq || '',
        roomQuery: rq,
        label: parts.join(' '),
      };
    }

    updateSearchHeaderMode(options = {}) {
      const isDual = Boolean(this.originEndpoint || this.destEndpoint);
      if (this.dom.searchBox) {
        this.dom.searchBox.classList.toggle('hidden', isDual);
      }
      if (this.dom.dualSearchBox) {
        this.dom.dualSearchBox.classList.toggle('hidden', !isDual);
      }

      if (!isDual) {
        this.activeSearchTarget = 'unified';
        return;
      }

      const activeEl = document.activeElement;
      if (this.dom.startSearchInput && (options.forceSyncInputs || activeEl !== this.dom.startSearchInput)) {
        const sVal = this.originEndpoint ? this.originEndpoint.label : '';
        this.dom.startSearchInput.value = sVal;
        if (this.dom.startClearBtn) {
          this.dom.startClearBtn.classList.toggle('hidden', !sVal);
        }
      }
      if (this.dom.endSearchInput && (options.forceSyncInputs || activeEl !== this.dom.endSearchInput)) {
        const eVal = this.destEndpoint ? this.destEndpoint.label : '';
        this.dom.endSearchInput.value = eVal;
        if (this.dom.endClearBtn) {
          this.dom.endClearBtn.classList.toggle('hidden', !eVal);
        }
      }
    }

    clearSingleEndpoint(which) {
      this.closeSearchDropdown();
      this.closeSectorPopover();
      this.stopPanelSimulation();
      if (this.nav && (this.nav.isSimulating || this.nav.simPhase === 'waiting_floor_change')) {
        this._suppressSharedSync = true;
        this.nav.stopIndoorSimulation();
        this._suppressSharedSync = false;
      }

      if (which === 'start') {
        this.originEndpoint = null;
        this.startId = null;
        if (this.dom.startSearchInput) this.dom.startSearchInput.value = '';
        if (this.dom.startClearBtn) this.dom.startClearBtn.classList.add('hidden');
      } else {
        this.destEndpoint = null;
        this.endId = null;
        this.pendingCrossBuilding = null;
        this.updateCrossBuildingBanner();
        if (this.dom.endSearchInput) this.dom.endSearchInput.value = '';
        if (this.dom.endClearBtn) this.dom.endClearBtn.classList.add('hidden');
      }

      this.curRoute = null;
      this.dualPanelRoutes = { stairs: null, elevator: null };
      if (this.nav) this.nav.dualRoutes = { elevator: null, stairs: null };

      if (!this.originEndpoint && !this.destEndpoint) {
        this.clearSelection();
        return;
      }

      this.updateSearchHeaderMode({ forceSyncInputs: true });
      this.updateGuideHintBanner();
      this.updateRouteControlBarUI();
      this.renderFloor();

      if (which === 'start' && this.dom.startSearchInput) {
        this.dom.startSearchInput.focus();
      } else if (which === 'end' && this.dom.endSearchInput) {
        this.dom.endSearchInput.focus();
      }
    }

    async swapEndpoints() {
      if (!this.originEndpoint && !this.destEndpoint) return;
      this.closeSearchDropdown();
      this.closeSectorPopover();
      this.stopPanelSimulation();
      if (this.nav && (this.nav.isSimulating || this.nav.simPhase === 'waiting_floor_change')) {
        this._suppressSharedSync = true;
        this.nav.stopIndoorSimulation();
        this._suppressSharedSync = false;
      }

      const nextOrigin = this.destEndpoint ? { ...this.destEndpoint } : null;
      const nextDest = this.originEndpoint ? { ...this.originEndpoint } : null;

      // 1) 한쪽만 선택된 상태: 위·아래 칸만 서로 맞바꿈
      if (!nextOrigin || !nextDest) {
        this.originEndpoint = nextOrigin;
        this.destEndpoint = nextDest;
        this.pendingCrossBuilding = null;
        this.updateCrossBuildingBanner();

        const curId = this.curData ? this.curData.buildingId : null;
        this.startId = nextOrigin && nextOrigin.buildingId === curId ? nextOrigin.sectorId : null;
        this.endId = nextDest && nextDest.buildingId === curId ? nextDest.sectorId : null;
        this.curRoute = null;
        this.dualPanelRoutes = { stairs: null, elevator: null };
        if (this.nav) this.nav.dualRoutes = { elevator: null, stairs: null };

        const activeEp = nextOrigin || nextDest;
        if (activeEp && activeEp.floorId && this.curData) {
          const fids = global.SuwonBuildingMap.getFloorIds(this.curData);
          if (fids.includes(activeEp.floorId)) this.curFloor = activeEp.floorId;
        }

        this.updateSearchHeaderMode({ forceSyncInputs: true });
        this.updateGuideHintBanner();
        this.updateRouteControlBarUI();
        this.renderFloor();
        this.notify('🔄 출발지와 도착지 입력 칸을 서로 바꿨습니다.');
        return;
      }

      // 2) 같은 건물 내부 출발 ↔ 도착 맞바꾸기
      if (nextOrigin.buildingId === nextDest.buildingId) {
        if (!this.curData || this.curData.buildingId !== nextOrigin.buildingId) {
          await this.selectBuilding(nextOrigin.buildingId, {
            browseOnly: true,
            preserveEndpoints: true,
            floorId: nextOrigin.floorId || null,
          });
        }
        if (!this.curData) return;

        this.pendingCrossBuilding = null;
        this.updateCrossBuildingBanner();

        const startSec =
          (nextOrigin.sectorId && global.SuwonBuildingMap.findSector(this.curData, nextOrigin.sectorId)) ||
          this.findSectorInBuilding(this.curData, nextOrigin.roomQuery || nextOrigin.sectorLabel, nextOrigin.floorId) ||
          this.findNearestEntranceSector(this.curData, NaN, NaN);
        const endSec =
          (nextDest.sectorId && global.SuwonBuildingMap.findSector(this.curData, nextDest.sectorId)) ||
          this.findSectorInBuilding(this.curData, nextDest.roomQuery || nextDest.sectorLabel, nextDest.floorId) ||
          this.findNearestEntranceSector(this.curData, NaN, NaN, startSec ? startSec.id : null);

        this.originEndpoint = startSec ? this.makeEndpointFromSector(this.curData, startSec) : nextOrigin;
        this.destEndpoint = endSec ? this.makeEndpointFromSector(this.curData, endSec) : nextDest;
        this.startId = startSec ? startSec.id : null;
        this.endId = endSec ? endSec.id : null;

        this.recomputeSameBuildingRoute({ resetFloorToStart: true });
        this.updateSearchHeaderMode({ forceSyncInputs: true });
        this.notify('🔄 출발지와 도착지를 서로 바꿔 경로를 재탐색했습니다.');
        return;
      }

      // 3) 타 건물 간(A건물 ↔ B건물) 출발 ↔ 도착 맞바꾸기!
      await this.selectBuilding(nextOrigin.buildingId, {
        browseOnly: true,
        preserveEndpoints: true,
        floorId: nextOrigin.floorId || null,
      });
      if (!this.curData) return;

      const originSec =
        (nextOrigin.sectorId && global.SuwonBuildingMap.findSector(this.curData, nextOrigin.sectorId)) ||
        (nextOrigin.roomQuery
          ? this.findSectorInBuilding(this.curData, nextOrigin.roomQuery, nextOrigin.floorId)
          : null) ||
        this.findNearestEntranceSector(this.curData, NaN, NaN);

      this.originEndpoint = originSec
        ? this.makeEndpointFromSector(this.curData, originSec)
        : nextOrigin;
      this.destEndpoint = nextDest;
      this.startId = originSec ? originSec.id : null;
      if (originSec && originSec.floor) {
        this.curFloor = originSec.floor;
      }

      this.startCrossBuildingExitRoute({
        targetPanelId: nextDest.buildingId,
        targetCampusId: PanelMapIndoorController.resolveCampusBuildingId(nextDest.buildingId),
        targetBuildingName: nextDest.buildingName,
        roomQuery: nextDest.roomQuery || nextDest.sectorLabel || null,
        floorId: nextDest.floorId || null,
        sectorId: nextDest.sectorId || null,
      });
      this.updateSearchHeaderMode({ forceSyncInputs: true });
      this.notify(`🔄 출발·도착을 맞바꿨습니다. [${this.getShortBuildingName(this.curData.name)}]에서 출발합니다.`);
    }

    recomputeSameBuildingRoute(options = {}) {
      if (!this.curData) return;
      const resetFloorToStart = Boolean(options.resetFloorToStart);
      this._usingPanelFallbackRoute = false;

      if (!this.startId || !this.endId || this.startId === this.endId) {
        this.curRoute = null;
        this.dualPanelRoutes = { stairs: null, elevator: null };
        if (this.nav) this.nav.dualRoutes = { elevator: null, stairs: null };
        this.updateRouteControlBarUI();
        this.updateGuideHintBanner();
        this.renderFloor();
        return;
      }

      if (this.nav && this.curData.buildingId === 'it_college') {
        const startSec = global.SuwonBuildingMap.findSector(this.curData, this.startId);
        const endSec = global.SuwonBuildingMap.findSector(this.curData, this.endId);
        const startNavId = startSec ? this.resolveNavNodeIdForPanelSector(startSec) : null;
        const endNavId = endSec ? this.resolveNavNodeIdForPanelSector(endSec) : null;

        const bothEntrances = Boolean(startNavId && endNavId && startNavId.startsWith('ent_') && endNavId.startsWith('ent_'));
        if (!startNavId || !endNavId || bothEntrances) {
          this._usingPanelFallbackRoute = true;
          this.computePanelDualRoutesAndRender();
          return;
        }

        if (startNavId.startsWith('ent_')) {
          this.nav.directionMode = 'enter';
          this.nav.customOriginNodeId = null;
          this.nav.selectedEntranceId = this.nav.getEntranceById(startNavId)?.id || this.nav.selectedEntranceId;
          this.nav.selectedRoomId = endNavId;
        } else if (endNavId.startsWith('ent_')) {
          this.nav.directionMode = 'exit';
          this.nav.customOriginNodeId = null;
          this.nav.startRoomId = startNavId;
          this.nav.selectedEntranceId = this.nav.getEntranceById(endNavId)?.id || this.nav.selectedEntranceId;
        } else {
          this.nav.directionMode = 'indoor';
          this.nav.customOriginNodeId = null;
          this.nav.startRoomId = startNavId;
          this.nav.selectedRoomId = endNavId;
        }

        this.nav.recalculateAndRender({ resetFloorToStart });
        if (!this.nav.getActiveRoute()) {
          this._usingPanelFallbackRoute = true;
          this.computePanelDualRoutesAndRender();
          return;
        }
        this.syncFromSharedEngine({ autoFollowFloor: resetFloorToStart });
        return;
      }

      this.computePanelDualRoutesAndRender();
    }

    // =========================================================================
    // [요구사항 2] 상단 캠퍼스 전체 통합 검색창 (현재 건물 + 타 건물 + 타 건물 모든 호실)
    // =========================================================================
    parseCampusBuildingAndRoom(rawText) {
      const text = String(rawText || '').trim();
      if (!text) return { buildingId: null, roomToken: '' };
      const lower = text.toLowerCase();
      const compact = lower.replace(/\s+/g, '');

      // 1) "건물명 + 호실/키워드" 패턴 (예: "경상관 205호", "인문대학 402호", "IT 301")
      let matchedBldgId = null;
      let remainder = '';

      if (this.catalog && Array.isArray(this.catalog.buildings)) {
        for (const b of this.catalog.buildings) {
          const aliases = [
            b.name.toLowerCase().replace(/\s+/g, ''),
            ...(PANEL_BUILDING_ALIASES[b.id] || []),
          ].sort((a, b2) => b2.length - a.length);

          for (const alias of aliases) {
            if (!alias || alias.length < 2) continue;
            if (compact.startsWith(alias)) {
              matchedBldgId = b.id;
              remainder = compact.slice(alias.length).replace(/^[\s·\-()]+/, '');
              break;
            }
          }
          if (matchedBldgId) break;
        }
      }

      // 공백으로 분리된 첫 토큰 검사 (예: "경상관 대강당", "중앙도서관 열람실")
      if (!matchedBldgId && text.includes(' ')) {
        const parts = text.split(/\s+/);
        const first = parts[0].toLowerCase();
        const rest = parts.slice(1).join(' ').trim();
        for (const [bId, aliases] of Object.entries(PANEL_BUILDING_ALIASES)) {
          if (aliases.some((a) => a === first || a.includes(first) || first.includes(a))) {
            matchedBldgId = bId;
            remainder = rest;
            break;
          }
        }
      }

      return { buildingId: matchedBldgId, roomToken: remainder };
    }

    async handleUnifiedSearchInput(rawQuery, targetMode) {
      if (!this.dom.searchDropdown) return;
      const mode = targetMode || this.activeSearchTarget || 'unified';
      const q = String(rawQuery || '').trim();
      const seq = ++this._searchSeq;

      await this.ensureCatalog();
      if (seq !== this._searchSeq) return;

      const items = [];
      const curBldgId = this.curData ? this.curData.buildingId : null;
      const hasOrigin = Boolean(this.startId || this.originEndpoint);
      const isStartMode = mode === 'start';
      const isEndMode = mode === 'end';

      // 빈 검색어: 현재 층 주요 호실 + 자주 찾는 캠퍼스 건물 빠른 목록
      if (!q) {
        if (this.curData) {
          const floorSecs = global.SuwonBuildingMap.listSectors(this.curData, this.curFloor, { excludeVoids: true })
            .filter((s) => s.type !== 'stairs' && s.type !== 'elevator' && (s.roomNumber || s.name))
            .slice(0, 6);
          if (floorSecs.length) {
            const secPrefix = isStartMode ? '출발지 선택 · ' : isEndMode ? '도착지 선택 · ' : '';
            items.push({ section: `${secPrefix}현재 건물 (${this.getShortBuildingName(this.curData.name)} ${this.curFloor})` });
            floorSecs.forEach((sec) => {
              items.push({
                kind: 'current_sector',
                badge: sec.floor,
                title: this.formatSectorLabel(sec),
                sub: sec.name && sec.name !== this.formatSectorLabel(sec) ? sec.name : (SECTOR_TYPE_LABELS[sec.type] || '공간'),
                actionTag: isStartMode ? '출발 선택' : isEndMode ? '도착 선택' : (hasOrigin ? '도착 선택' : '위치 보기'),
                sector: sec,
                targetMode: mode,
              });
            });
          }
        }
        items.push({ section: isStartMode ? '다른 건물을 출발지로 선택' : '수원대학교 다른 건물로 이동' });
        const quickIds = ['it_college', 'global_business', 'central_library', 'future_innovation', 'humanities_college', 'student_union', 'amaranth_hall', 'music_college'];
        quickIds.forEach((qid) => {
          if (qid === curBldgId) return;
          const meta = this.catalog.buildings.find((b) => b.id === qid);
          if (!meta) return;
          items.push({
            kind: 'other_building',
            badge: `${meta.floorOrder.length}개층`,
            isOther: true,
            title: meta.name,
            sub: isStartMode
              ? '해당 건물 1층 출입구에서 출발'
              : (isEndMode || hasOrigin ? '실내외 연속 경로 연결' : '도식화 실내지도 열기'),
            actionTag: isStartMode ? '출발 선택' : (isEndMode || hasOrigin ? '길안내' : '도면 이동'),
            buildingId: meta.id,
            buildingName: meta.name,
            targetMode: mode,
          });
        });
        this.renderSearchDropdown(items);
        return;
      }

      const normQ = q.toLowerCase().replace(/\s+/g, '');
      const digitsOnly = normQ.replace(/호$/, '');

      // 1) 현재 건물 내부 호실/공간 매칭
      if (this.curData) {
        const curAll = global.SuwonBuildingMap.listSectors(this.curData, null, { excludeVoids: true })
          .filter((s) => s.type !== 'stairs' && s.type !== 'elevator');
        const curMatches = curAll.filter((s) => {
          const fields = [
            s.floor || '',
            s.roomNumber || '',
            s.name || '',
            s.shortLabel || '',
            SECTOR_TYPE_LABELS[s.type] || '',
          ].map((v) => String(v).toLowerCase().replace(/\s+/g, ''));
          return fields.some((f) => f && (f.includes(normQ) || (digitsOnly && f.includes(digitsOnly))));
        });
        // 정확한 호수 일치 우선 정렬
        curMatches.sort((a, b) => {
          const aExact = this.matchesRoomNumberToken(a.roomNumber, digitsOnly) ? 0 : 1;
          const bExact = this.matchesRoomNumberToken(b.roomNumber, digitsOnly) ? 0 : 1;
          return aExact - bExact;
        });
        if (curMatches.length) {
          items.push({ section: `현재 건물 · ${this.curData.name}` });
          curMatches.slice(0, 8).forEach((sec) => {
            items.push({
              kind: 'current_sector',
              badge: sec.floor,
              title: this.formatSectorLabel(sec),
              sub: sec.name && sec.name !== this.formatSectorLabel(sec) ? sec.name : (SECTOR_TYPE_LABELS[sec.type] || '실내 공간'),
              actionTag: isStartMode ? '출발 선택' : isEndMode ? '도착 선택' : (hasOrigin ? '도착 안내' : '선택'),
              sector: sec,
              targetMode: mode,
            });
          });
        }
      }

      // 2) "타 건물 + 호실" 조합 파싱 및 실제 타 건물 도면 데이터 검색!
      const parsed = this.parseCampusBuildingAndRoom(q);
      if (parsed.buildingId && parsed.roomToken) {
        const targetMeta = this.catalog.buildings.find((b) => b.id === parsed.buildingId);
        if (targetMeta) {
          const targetData = await this.loadBuildingDataById(targetMeta.id);
          if (seq !== this._searchSeq) return;

          const roomTokenNorm = parsed.roomToken.toLowerCase().replace(/호$/, '');
          const floorHintMatch = roomTokenNorm.match(/^([1-9])\d{2}$/);
          const basementHintMatch = roomTokenNorm.match(/^b([1-3])\d{2}$/i);
          const floorHint = floorHintMatch
            ? `${floorHintMatch[1]}F`
            : (basementHintMatch ? `B${basementHintMatch[1]}F` : null);

          let roomMatches = [];
          if (targetData) {
            const targetSectors = global.SuwonBuildingMap.listSectors(targetData, null, { excludeVoids: true })
              .filter((s) => s.type !== 'stairs' && s.type !== 'elevator');
            const isNumericToken = /^\d{2,4}$/.test(roomTokenNorm);
            roomMatches = targetSectors.filter((s) => {
              const rn = String(s.roomNumber || '').toLowerCase().replace(/\s+/g, '').replace(/호$/, '');
              const nm1 = String(s.name || '').toLowerCase().replace(/\s+/g, '');
              const nm2 = String(s.shortLabel || '').toLowerCase().replace(/\s+/g, '');
              if (this.matchesRoomNumberToken(s.roomNumber, roomTokenNorm)) return true;
              if (rn && !isNumericToken && rn.includes(roomTokenNorm)) return true;
              const matchName = (txt) =>
                txt &&
                txt.includes(roomTokenNorm) &&
                !txt.includes('공간' + roomTokenNorm) &&
                (!isNumericToken || new RegExp(`(^|\\D)${roomTokenNorm}(\\D|$)`).test(txt));
              return matchName(nm1) || matchName(nm2);
            });
          }

          items.push({ section: `${targetMeta.name} 호실 검색` });
          if (roomMatches.length) {
            roomMatches.slice(0, 6).forEach((sec) => {
              const isSameBldg = targetMeta.id === curBldgId;
              items.push({
                kind: isSameBldg ? 'current_sector' : 'other_room',
                badge: sec.floor,
                isOther: !isSameBldg,
                title: `${this.getShortBuildingName(targetMeta.name)} ${this.formatSectorLabel(sec)}`,
                sub: sec.name || `${sec.floor} 실내 공간`,
                actionTag: isStartMode
                  ? '출발 선택'
                  : (isEndMode ? (isSameBldg ? '도착 선택' : '실내외 길안내') : (!isSameBldg && hasOrigin ? '실내외 길안내' : '바로 이동')),
                sector: isSameBldg ? sec : null,
                sectorId: sec.id,
                buildingId: targetMeta.id,
                buildingName: targetMeta.name,
                roomQuery: this.formatSectorLabel(sec),
                floorId: sec.floor,
                targetMode: mode,
              });
            });
          } else {
            const labelRoom = /^\d{3,4}$/.test(roomTokenNorm) ? `${roomTokenNorm}호` : parsed.roomToken;
            items.push({
              kind: targetMeta.id === curBldgId ? 'other_building' : 'other_room',
              badge: floorHint || '호실',
              isOther: targetMeta.id !== curBldgId,
              title: `${this.getShortBuildingName(targetMeta.name)} ${labelRoom}`,
              sub: isStartMode
                ? `${targetMeta.name} ${floorHint || ''} 출발지로 지정`
                : ((isEndMode || hasOrigin) && targetMeta.id !== curBldgId ? '출구 ➔ 야외 보행로 ➔ 목표 건물 연결' : `${targetMeta.name} ${floorHint || ''} 도식화 도면 열기`),
              actionTag: isStartMode ? '출발 선택' : ((isEndMode || hasOrigin) && targetMeta.id !== curBldgId ? '실내외 길안내' : '바로 이동'),
              buildingId: targetMeta.id,
              buildingName: targetMeta.name,
              roomQuery: labelRoom,
              floorId: floorHint,
              targetMode: mode,
            });
          }
        }
      }

      // 3) 캠퍼스 전체 23개 건물 이름·별칭 매칭
      const bldgMatches = this.catalog.buildings.filter((b) => {
        const aliases = PANEL_BUILDING_ALIASES[b.id] || [];
        const bNorm = b.name.toLowerCase().replace(/\s+/g, '');
        return (
          bNorm.includes(normQ) ||
          aliases.some((a) => a.includes(normQ) || normQ.includes(a))
        );
      });

      if (bldgMatches.length) {
        items.push({ section: '수원대학교 전체 건물' });
        bldgMatches.slice(0, 8).forEach((meta) => {
          const isCur = meta.id === curBldgId;
          items.push({
            kind: 'other_building',
            badge: isCur ? '현재 건물' : `${meta.floorOrder.length}개층`,
            isOther: !isCur,
            title: meta.name,
            sub: isStartMode
              ? `${meta.name} 출입구를 출발지로 지정`
              : (!isCur && (isEndMode || hasOrigin) ? '현재 실내 출발지 ➔ 출구 ➔ 야외 ➔ 목표 건물' : `${meta.floorOrder.join(' · ')}`),
            actionTag: isStartMode ? '출발 선택' : (!isCur && (isEndMode || hasOrigin) ? '실내외 길안내' : '도면 열기'),
            buildingId: meta.id,
            buildingName: meta.name,
            targetMode: mode,
          });
        });
      }

      this.renderSearchDropdown(items);
    }

    renderSearchDropdown(items) {
      if (!this.dom.searchDropdown) return;
      if (!items.length) {
        this.dom.searchDropdown.innerHTML = `<div class="pm-sd-empty">일치하는 건물 또는 강의실이 없습니다.</div>`;
        this.dom.searchDropdown.classList.remove('hidden');
        return;
      }

      this.dom.searchDropdown.innerHTML = '';
      items.forEach((item) => {
        if (item.section) {
          const secEl = document.createElement('div');
          secEl.className = 'pm-sd-section';
          secEl.textContent = item.section;
          this.dom.searchDropdown.appendChild(secEl);
          return;
        }
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'pm-sd-item';
        btn.setAttribute('role', 'option');
        btn.innerHTML = `
          <span class="pm-sd-left">
            <span class="pm-sd-badge ${item.isOther ? 'other-bldg' : ''}">${this.escapeHtml(item.badge || '')}</span>
            <span class="pm-sd-texts">
              <span class="pm-sd-title">${this.escapeHtml(item.title)}</span>
              <span class="pm-sd-sub">${this.escapeHtml(item.sub || '')}</span>
            </span>
          </span>
          <span class="pm-sd-action-tag">${this.escapeHtml(item.actionTag || '')}</span>
        `;
        btn.addEventListener('click', () => this.selectUnifiedSearchItem(item));
        this.dom.searchDropdown.appendChild(btn);
      });

      this.dom.searchDropdown.classList.remove('hidden');
    }

    closeSearchDropdown() {
      if (this.dom.searchDropdown) {
        this.dom.searchDropdown.classList.add('hidden');
      }
    }

    async selectUnifiedSearchItem(item) {
      this.closeSearchDropdown();
      this.closeSectorPopover();
      if (this.dom.searchInput) this.dom.searchInput.blur();
      if (this.dom.startSearchInput) this.dom.startSearchInput.blur();
      if (this.dom.endSearchInput) this.dom.endSearchInput.blur();

      const mode = item.targetMode || this.activeSearchTarget || 'unified';
      const targetPanelId = item.buildingId;
      const curPanelId = this.curData ? this.curData.buildingId : null;
      const isDifferentBuilding = Boolean(targetPanelId && curPanelId && targetPanelId !== curPanelId);

      // -----------------------------------------------------------------------
      // A) 2단 [출발지점] 입력창에서 선택한 경우
      // -----------------------------------------------------------------------
      if (mode === 'start') {
        if (item.kind === 'current_sector' && item.sector) {
          const sec = item.sector;
          if (this.destEndpoint && this.destEndpoint.buildingId !== curPanelId) {
            this.originEndpoint = this.makeEndpointFromSector(this.curData, sec);
            this.startId = sec.id;
            this.curFloor = sec.floor;
            this.startCrossBuildingExitRoute({
              targetPanelId: this.destEndpoint.buildingId,
              targetCampusId: PanelMapIndoorController.resolveCampusBuildingId(this.destEndpoint.buildingId),
              targetBuildingName: this.destEndpoint.buildingName,
              roomQuery: this.destEndpoint.roomQuery || null,
              floorId: this.destEndpoint.floorId || null,
              sectorId: this.destEndpoint.sectorId || null,
            });
            this.updateSearchHeaderMode({ forceSyncInputs: true });
            return;
          }
          if (sec.floor !== this.curFloor) {
            this.curFloor = sec.floor;
            this.resetViewTransform();
          }
          this.setOriginSector(sec);
          return;
        }

        // 타 건물(또는 건물명)을 출발지로 지정 -> 해당 건물로 지도 이동 후 출발지 연결
        const prevDest = this.destEndpoint ? { ...this.destEndpoint } : null;
        if (targetPanelId && targetPanelId !== curPanelId) {
          await this.selectBuilding(targetPanelId, {
            floorId: item.floorId || null,
            browseOnly: true,
            preserveEndpoints: true,
          });
        }
        if (!this.curData) return;

        let originSec =
          (item.sectorId && global.SuwonBuildingMap.findSector(this.curData, item.sectorId)) ||
          (item.roomQuery ? this.findSectorInBuilding(this.curData, item.roomQuery, item.floorId) : null) ||
          this.findNearestEntranceSector(this.curData, NaN, NaN);

        this.originEndpoint = originSec
          ? this.makeEndpointFromSector(this.curData, originSec)
          : this.makeEndpointFromBuildingMeta(this.curData.buildingId, this.curData.name, {
              floorId: item.floorId,
              roomQuery: item.roomQuery,
            });
        this.startId = originSec ? originSec.id : null;
        if (originSec && originSec.floor) this.curFloor = originSec.floor;

        if (!prevDest) {
          this.destEndpoint = null;
          this.endId = null;
          this.updateSearchHeaderMode({ forceSyncInputs: true });
          this.updateGuideHintBanner();
          this.updateRouteControlBarUI();
          this.renderFloor();
          this.notify(`🚩 출발지: [${this.originEndpoint.label}] — 도착지를 선택하거나 검색하세요.`);
          return;
        }

        if (prevDest.buildingId === this.curData.buildingId) {
          // 새 출발 건물과 기존 도착 건물이 같아진 경우 -> 같은 건물 실내 경로 계산!
          const destSec =
            (prevDest.sectorId && global.SuwonBuildingMap.findSector(this.curData, prevDest.sectorId)) ||
            (prevDest.roomQuery ? this.findSectorInBuilding(this.curData, prevDest.roomQuery, prevDest.floorId) : null);
          if (destSec && originSec && destSec.id === originSec.id) {
            this.destEndpoint = null;
            this.endId = null;
            this.updateSearchHeaderMode({ forceSyncInputs: true });
            this.updateGuideHintBanner();
            this.updateRouteControlBarUI();
            this.renderFloor();
            this.notify('출발지와 도착지가 같아 도착지를 비웠습니다. 다른 호실을 선택해 주세요.');
            return;
          }
          this.destEndpoint = destSec ? this.makeEndpointFromSector(this.curData, destSec) : prevDest;
          this.endId = destSec ? destSec.id : null;
          this.pendingCrossBuilding = null;
          this.updateCrossBuildingBanner();
          this.recomputeSameBuildingRoute({ resetFloorToStart: true });
          this.updateSearchHeaderMode({ forceSyncInputs: true });
          return;
        }

        // 타 건물 간 경로 (새 출발 건물 -> 기존 도착 건물)
        this.destEndpoint = prevDest;
        this.startCrossBuildingExitRoute({
          targetPanelId: prevDest.buildingId,
          targetCampusId: PanelMapIndoorController.resolveCampusBuildingId(prevDest.buildingId),
          targetBuildingName: prevDest.buildingName,
          roomQuery: prevDest.roomQuery || null,
          floorId: prevDest.floorId || null,
          sectorId: prevDest.sectorId || null,
        });
        this.updateSearchHeaderMode({ forceSyncInputs: true });
        return;
      }

      // -----------------------------------------------------------------------
      // B) 2단 [도착지점] 입력창에서 선택한 경우
      // -----------------------------------------------------------------------
      if (mode === 'end') {
        if (item.kind === 'current_sector' && item.sector) {
          const sec = item.sector;
          if (!this.startId && sec.floor !== this.curFloor) {
            this.curFloor = sec.floor;
            this.resetViewTransform();
          }
          this.setDestinationSector(sec);
          return;
        }

        if (isDifferentBuilding) {
          const destEp = this.makeEndpointFromBuildingMeta(targetPanelId, item.buildingName || targetPanelId, {
            sectorId: item.sectorId || null,
            floorId: item.floorId || null,
            roomQuery: item.roomQuery || null,
          });
          if (this.startId) {
            this.destEndpoint = destEp;
            this.startCrossBuildingExitRoute({
              targetPanelId,
              targetCampusId: PanelMapIndoorController.resolveCampusBuildingId(targetPanelId),
              targetBuildingName: item.buildingName || targetPanelId,
              roomQuery: item.roomQuery || null,
              floorId: item.floorId || null,
              sectorId: item.sectorId || null,
            });
            this.updateSearchHeaderMode({ forceSyncInputs: true });
            return;
          }
          // 출발지 미지정 상태에서 타 건물 도착지 지정 -> 해당 건물로 이동 후 도착지로 세팅
          await this.selectBuilding(targetPanelId, {
            floorId: item.floorId || null,
            browseOnly: true,
            preserveEndpoints: true,
          });
          if (!this.curData) return;
          const destSec =
            (item.sectorId && global.SuwonBuildingMap.findSector(this.curData, item.sectorId)) ||
            (item.roomQuery ? this.findSectorInBuilding(this.curData, item.roomQuery, item.floorId) : null) ||
            this.findNearestEntranceSector(this.curData, NaN, NaN);
          if (destSec) {
            this.setDestinationSector(destSec);
          } else {
            this.destEndpoint = destEp;
            this.updateSearchHeaderMode({ forceSyncInputs: true });
            this.updateGuideHintBanner();
            this.renderFloor();
          }
          return;
        }

        // 같은 건물 내 호실/건물 선택
        const sec =
          (item.sectorId && this.curData && global.SuwonBuildingMap.findSector(this.curData, item.sectorId)) ||
          (item.roomQuery && this.curData ? this.findSectorInBuilding(this.curData, item.roomQuery, item.floorId) : null) ||
          (this.curData ? this.findNearestEntranceSector(this.curData, NaN, NaN, this.startId) : null);
        if (sec) {
          this.setDestinationSector(sec);
        }
        return;
      }

      // -----------------------------------------------------------------------
      // C) 평소 상태 (단일 통합 검색창)에서 선택한 경우
      // -----------------------------------------------------------------------
      if (item.kind === 'current_sector' && item.sector) {
        const sec = item.sector;
        if (this.startId && this.startId !== sec.id) {
          this.setDestinationSector(sec);
        } else {
          if (sec.floor !== this.curFloor) {
            this.curFloor = sec.floor;
            this.resetViewTransform();
          }
          this.endId = sec.id;
          this.renderFloor();
          this.updateGuideHintBanner();
          setTimeout(() => this.openSectorPopover(sec), 50);
        }
        return;
      }

      if (isDifferentBuilding && this.startId) {
        // 출발지가 지정되어 있음 -> [현재 건물 호실 -> 출입구 -> 야외 보행로 -> 목표 건물 출입구 -> 목표 호실] 연동!
        this.destEndpoint = this.makeEndpointFromBuildingMeta(targetPanelId, item.buildingName || targetPanelId, {
          sectorId: item.sectorId || null,
          floorId: item.floorId || null,
          roomQuery: item.roomQuery || null,
        });
        this.startCrossBuildingExitRoute({
          targetPanelId,
          targetCampusId: PanelMapIndoorController.resolveCampusBuildingId(targetPanelId),
          targetBuildingName: item.buildingName || targetPanelId,
          roomQuery: item.roomQuery || null,
          floorId: item.floorId || null,
          sectorId: item.sectorId || null,
        });
        this.updateSearchHeaderMode({ forceSyncInputs: true });
        return;
      }

      // 출발지 없음 -> 해당 건물(및 호실 층)의 도식화 지도로 즉시 이동! (단일 검색창 유지)
      await this.selectBuilding(targetPanelId, {
        roomQuery: item.roomQuery || null,
        floorId: item.floorId || null,
        browseOnly: true,
      });
    }

    startCrossBuildingExitRoute(targetPayload) {
      if (!targetPayload || !this.curData) return;
      this.stopPanelSimulation();
      this.pendingCrossBuilding = { ...targetPayload };

      const curCampusId = PanelMapIndoorController.resolveCampusBuildingId(this.curData.buildingId);
      const destLabel = targetPayload.roomQuery
        ? `${this.getShortBuildingName(targetPayload.targetBuildingName)} ${targetPayload.roomQuery}`
        : this.getShortBuildingName(targetPayload.targetBuildingName);

      // 도착지 엔드포인트가 타 건물 정보와 동기화되도록 보장
      this.destEndpoint = this.makeEndpointFromBuildingMeta(
        targetPayload.targetPanelId,
        targetPayload.targetBuildingName,
        {
          sectorId: targetPayload.sectorId || null,
          floorId: targetPayload.floorId || null,
          roomQuery: targetPayload.roomQuery || null,
        }
      );

      if (this.nav && this.curData.buildingId === 'it_college') {
        const startSec = global.SuwonBuildingMap.findSector(this.curData, this.startId);
        const startNavId = startSec ? this.resolveNavNodeIdForPanelSector(startSec) : null;
        const resolvedExitEnt = this.nav.router.resolveEntranceForOutdoorOrigin(
          targetPayload.targetCampusId,
          'shortest'
        );

        if (startNavId && !startNavId.startsWith('ent_')) {
          this._usingPanelFallbackRoute = false;
          this.nav.directionMode = 'exit';
          this.nav.outdoorDestId = targetPayload.targetCampusId;
          this.nav.outdoorDestName = destLabel;
          this.nav.startRoomId = startNavId;
          this.nav.customOriginNodeId = null;
          if (resolvedExitEnt) this.nav.selectedEntranceId = resolvedExitEnt.id;
          this.nav.recalculateAndRender({ resetFloorToStart: true });
          this.syncFromSharedEngine({ autoFollowFloor: true });
        } else {
          // 이미 출입구이거나 5F 등 확장 섹터인 경우 범용 복도 라우터로 출구 안내
          this._usingPanelFallbackRoute = true;
          const exitSec = this.findNearestEntranceSector(this.curData, NaN, NaN, this.startId);
          if (exitSec && exitSec.id !== this.startId) {
            this.endId = exitSec.id;
            this.computePanelDualRoutesAndRender();
          } else {
            this.endId = null;
            this.curRoute = null;
            this.updateRouteControlBarUI();
            this.renderFloor();
          }
        }
      } else {
        // 전 건물(22개동) 출발 -> 최인접 1F 출구 섹터로 실내 탈출 경로 자동 계산
        const exitSec = this.findNearestEntranceSector(this.curData, NaN, NaN, this.startId);
        if (exitSec && exitSec.id !== this.startId) {
          this.endId = exitSec.id;
          this.computePanelDualRoutesAndRender();
        } else {
          this.endId = null;
          this.curRoute = null;
          this.updateRouteControlBarUI();
          this.renderFloor();
        }
      }

      this.pendingCrossBuilding.originCampusId = curCampusId;
      this.updateCrossBuildingBanner();
      this.updateSearchHeaderMode({ forceSyncInputs: true });
      this.notify(`🚪 [${this.getShortBuildingName(this.curData.name)}] 출구로 나간 뒤 [${destLabel}]까지 야외·실내 연속 경로로 연결합니다.`);
    }

    updateCrossBuildingBanner() {
      if (!this.dom.crossBanner) return;
      const p = this.pendingCrossBuilding;
      if (!p) {
        this.dom.crossBanner.classList.add('hidden');
        return;
      }
      const destLabel = p.roomQuery ? `${p.targetBuildingName} ${p.roomQuery}` : p.targetBuildingName;
      if (this.dom.crossTitle) {
        this.dom.crossTitle.textContent = `🚪 1단계: 현재 건물 출구로 이동 ➔ ${destLabel}`;
      }
      if (this.dom.crossSub) {
        this.dom.crossSub.textContent = `출입구 통과 후 야외 보행로를 거쳐 ${destLabel} 실내 안내로 자동 연결됩니다.`;
      }
      this.dom.crossBanner.classList.remove('hidden');
    }

    launchPendingCrossBuildingOutdoor() {
      const payload = this.pendingCrossBuilding;
      if (!payload) return;
      this.pendingCrossBuilding = null;
      this.updateCrossBuildingBanner();
      this.close({ silent: true });
      if (typeof this.onCrossBuildingOutdoorTransition === 'function') {
        this.onCrossBuildingOutdoorTransition(payload);
      }
    }

    // =========================================================================
    // [요구사항 3] 호실 클릭 말풍선 팝오버 ([🚩 출발] / [🏁 도착]) & 경로 컨트롤 바
    // =========================================================================
    formatFloorAndSector(floorId, sectorLabel) {
      const fl = String(floorId || '').trim();
      const lbl = String(sectorLabel || '').trim();
      if (!fl) return lbl;
      if (lbl.toUpperCase().startsWith(fl.toUpperCase() + ' ') || lbl.toUpperCase() === fl.toUpperCase()) {
        return lbl;
      }
      return `${fl} ${lbl}`.trim();
    }

    formatSectorLabel(sec) {
      if (!sec) return '선택 공간';
      const shortLbl = String(sec.shortLabel || '').trim();
      const fullName = String(sec.name || '').trim();
      if (sec.roomNumber) {
        const rn = String(sec.roomNumber).trim();
        // 도면 라벨 자체가 "NNN호(방 이름)" / "101호/102호(전산실)" 형식이면 그대로 통일 표기
        if (shortLbl && /\d+호(?:\s*\/\s*\d+호)?\s*\(/.test(shortLbl)) return shortLbl;
        if (fullName && /\d+호(?:\s*\/\s*\d+호)?\s*\(/.test(fullName)) return fullName;
        if (/호(\s|$)/.test(rn) || /[가-힣]/.test(rn)) return rn;
        return `${rn}호`;
      }
      return shortLbl || fullName || sec.id;
    }

    handleSectorPick(sec) {
      if (!sec || sec.type === 'void') return;
      this.openSectorPopover(sec);
    }

    openSectorPopover(sec) {
      if (!sec || !this.dom.popover || !this.dom.canvasWrap) return;
      this.popoverSector = sec;

      const label = this.formatSectorLabel(sec);
      const rawName = String(sec.name || '').trim();
      const displayText =
        rawName && rawName.includes(label)
          ? rawName
          : rawName && rawName !== label
          ? `${label} ${rawName}`
          : label;
      if (this.dom.popoverTitle) {
        this.dom.popoverTitle.textContent = `[${sec.floor}] ${displayText}`;
      }

      // SVG 섹터 중심을 canvasWrap 기준 픽셀 좌표로 변환해 말풍선을 해당 호실 바로 위에 배치
      const wrapRect = this.dom.canvasWrap.getBoundingClientRect();
      let leftPx = wrapRect.width / 2;
      let topPx = wrapRect.height / 2;

      const svgEl = this.dom.svgHost ? this.dom.svgHost.querySelector('svg') : null;
      if (svgEl && Array.isArray(sec.center)) {
        try {
          const pt = svgEl.createSVGPoint();
          pt.x = sec.center[0];
          pt.y = sec.center[1];
          const ctm = svgEl.getScreenCTM();
          if (ctm) {
            const screenPt = pt.matrixTransform(ctm);
            leftPx = screenPt.x - wrapRect.left;
            topPx = screenPt.y - wrapRect.top - 14;
          }
        } catch (e) {
          // fallback center
        }
      }

      this.dom.popover.classList.remove('hidden');
      const popWidth = this.dom.popover.offsetWidth || 236;
      const marginX = Math.max(115, Math.ceil(popWidth / 2) + 12);
      leftPx = Math.max(marginX, Math.min(wrapRect.width - marginX, leftPx));
      const placeBelow = topPx < 105;
      if (placeBelow) {
        topPx = Math.min(wrapRect.height - 105, Math.max(24, topPx + 32));
      } else {
        topPx = Math.max(96, Math.min(wrapRect.height - 24, topPx));
      }

      this.dom.popover.classList.toggle('below', placeBelow);
      this.dom.popover.style.left = `${leftPx.toFixed(0)}px`;
      this.dom.popover.style.top = `${topPx.toFixed(0)}px`;
    }

    closeSectorPopover() {
      this.popoverSector = null;
      if (this.dom.popover) {
        this.dom.popover.classList.add('hidden');
      }
    }

    setOriginSector(sec) {
      if (!sec || !this.curData) return;
      this.stopPanelSimulation();
      if (this.nav && (this.nav.isSimulating || this.nav.simPhase === 'waiting_floor_change')) {
        this._suppressSharedSync = true;
        this.nav.stopIndoorSimulation();
        this._suppressSharedSync = false;
      }

      this.startId = sec.id;
      this.originEndpoint = this.makeEndpointFromSector(this.curData, sec);

      // 기존에 타 건물 도착지가 지정돼 있었다면 실내외 연속 경로 유지 재계산
      if (this.destEndpoint && this.destEndpoint.buildingId !== this.curData.buildingId) {
        this.startCrossBuildingExitRoute({
          targetPanelId: this.destEndpoint.buildingId,
          targetCampusId: PanelMapIndoorController.resolveCampusBuildingId(this.destEndpoint.buildingId),
          targetBuildingName: this.destEndpoint.buildingName,
          roomQuery: this.destEndpoint.roomQuery || null,
          floorId: this.destEndpoint.floorId || null,
          sectorId: this.destEndpoint.sectorId || null,
        });
        this.updateSearchHeaderMode({ forceSyncInputs: true });
        return;
      }

      this.pendingCrossBuilding = null;
      this.updateCrossBuildingBanner();

      if (this.endId === this.startId) {
        this.endId = null;
        this.destEndpoint = null;
      } else if (this.endId && !this.destEndpoint) {
        const endSec = global.SuwonBuildingMap.findSector(this.curData, this.endId);
        if (endSec) this.destEndpoint = this.makeEndpointFromSector(this.curData, endSec);
      }

      this.updateSearchHeaderMode({ forceSyncInputs: true });

      if (this.endId) {
        this.recomputeSameBuildingRoute({ resetFloorToStart: false });
        return;
      }

      this.curRoute = null;
      this.dualPanelRoutes = { stairs: null, elevator: null };
      if (this.nav) this.nav.dualRoutes = { elevator: null, stairs: null };
      this.updateRouteControlBarUI();
      this.updateGuideHintBanner();
      this.renderFloor();
      this.notify(`🚩 출발지: [${sec.floor}] ${this.formatSectorLabel(sec)} — 도착할 호실을 선택하거나 검색하세요.`);
    }

    setDestinationSector(sec) {
      if (!sec || !this.curData) return;
      this.stopPanelSimulation();
      if (this.nav && (this.nav.isSimulating || this.nav.simPhase === 'waiting_floor_change')) {
        this._suppressSharedSync = true;
        this.nav.stopIndoorSimulation();
        this._suppressSharedSync = false;
      }
      this.pendingCrossBuilding = null;
      this.updateCrossBuildingBanner();

      this.endId = sec.id;
      this.destEndpoint = this.makeEndpointFromSector(this.curData, sec);

      if (this.startId === this.endId) {
        this.startId = null;
        this.originEndpoint = null;
      } else if (this.startId && !this.originEndpoint) {
        const startSec = global.SuwonBuildingMap.findSector(this.curData, this.startId);
        if (startSec) this.originEndpoint = this.makeEndpointFromSector(this.curData, startSec);
      }

      this.updateSearchHeaderMode({ forceSyncInputs: true });

      if (this.startId) {
        this.recomputeSameBuildingRoute({ resetFloorToStart: false });
        return;
      }

      this.curRoute = null;
      this.dualPanelRoutes = { stairs: null, elevator: null };
      if (this.nav) this.nav.dualRoutes = { elevator: null, stairs: null };
      this.updateRouteControlBarUI();
      this.updateGuideHintBanner();
      this.renderFloor();
      this.notify(`🏁 도착지: [${sec.floor}] ${this.formatSectorLabel(sec)} — 출발할 호실을 지도에서 선택하거나 검색하세요.`);
    }

    updateGuideHintBanner() {
      if (!this.dom.guideHintBanner || !this.dom.guideHintText) return;
      const hasBoth = Boolean((this.startId && this.endId && this.startId !== this.endId) || (this.originEndpoint && this.destEndpoint));
      if (hasBoth || (!this.originEndpoint && !this.destEndpoint)) {
        this.dom.guideHintBanner.classList.add('hidden');
        return;
      }

      if (this.originEndpoint && !this.destEndpoint) {
        this.dom.guideHintText.textContent = `🚩 [${this.originEndpoint.label}] 출발 · 도착할 호실을 지도에서 선택하거나 상단에서 검색하세요.`;
      } else if (!this.originEndpoint && this.destEndpoint) {
        this.dom.guideHintText.textContent = `🏁 [${this.destEndpoint.label}] 도착 · 출발할 호실을 지도에서 선택하거나 [📡 실내 GPS]를 켜세요.`;
      }
      this.dom.guideHintBanner.classList.remove('hidden');
    }

    clearSelection() {
      this.stopPanelSimulation();
      if (this.nav) {
        this._suppressSharedSync = true;
        if (this.nav.isSimulating || this.nav.simPhase === 'waiting_floor_change') {
          this.nav.stopIndoorSimulation();
        }
        this.nav.dualRoutes = { elevator: null, stairs: null };
        this._suppressSharedSync = false;
      }
      this._usingPanelFallbackRoute = false;
      this.closeSectorPopover();
      this.closeSearchDropdown();
      this.startId = null;
      this.endId = null;
      this.originEndpoint = null;
      this.destEndpoint = null;
      this.curRoute = null;
      this.dualPanelRoutes = { stairs: null, elevator: null };
      this.pendingCrossBuilding = null;
      if (this.dom.startSearchInput) this.dom.startSearchInput.value = '';
      if (this.dom.endSearchInput) this.dom.endSearchInput.value = '';
      this.updateCrossBuildingBanner();
      this.updateSearchHeaderMode({ forceSyncInputs: true });
      this.updateGuideHintBanner();
      this.updateRouteControlBarUI();
      this.renderFloor();
    }

    // =========================================================================
    // [요구사항 3] 계단 vs 엘리베이터 전환 & 컴팩트 하단 컨트롤 바 (23개 전 건물!)
    // =========================================================================
    estimatePanelRouteMetrics(route, mode) {
      if (!route || !route.ok) return { meters: 0, minutes: 1 };
      const pxDist = Number(route.totalDistance) || 120;
      const meters = Math.max(10, Math.round(pxDist * 0.12));
      const transfers = Array.isArray(route.transfers) ? route.transfers.length : 0;
      const walkMin = meters / 65;
      const verticalMin = transfers * (mode === 'elevator' ? 0.9 : 0.65);
      const minutes = Math.max(1, Math.round(walkMin + verticalMin));
      return { meters, minutes };
    }

    computePanelDualRoutesAndRender() {
      if (!this.curData || !this.startId || !this.endId) return;
      const rStairs = global.SuwonBuildingMap.findCorridorRoute(this.curData, this.startId, this.endId, { mode: 'stairs' });
      const rElv = global.SuwonBuildingMap.findCorridorRoute(this.curData, this.startId, this.endId, { mode: 'elevator' });
      const rAny = (!rStairs.ok && !rElv.ok)
        ? global.SuwonBuildingMap.findCorridorRoute(this.curData, this.startId, this.endId, { mode: 'any' })
        : null;

      this.dualPanelRoutes = {
        stairs: rStairs.ok ? rStairs : (rAny && rAny.ok ? rAny : null),
        elevator: rElv.ok ? rElv : (rAny && rAny.ok ? rAny : null),
      };

      let chosen = this.routeMode === 'stairs' ? this.dualPanelRoutes.stairs : this.dualPanelRoutes.elevator;
      if (!chosen) {
        chosen = this.dualPanelRoutes.elevator || this.dualPanelRoutes.stairs || rStairs;
        if (chosen === this.dualPanelRoutes.stairs) this.routeMode = 'stairs';
        else if (chosen === this.dualPanelRoutes.elevator) this.routeMode = 'elevator';
      }
      this.curRoute = chosen;

      if (!chosen || !chosen.ok) {
        this.notify((chosen && chosen.error) || '선택한 두 공간의 복도 경로를 찾을 수 없습니다.');
        this.updateRouteControlBarUI();
        this.renderFloor();
        return;
      }

      if (chosen.start && chosen.start.floor && chosen.start.floor !== this.curFloor) {
        this.curFloor = chosen.start.floor;
        this.resetViewTransform();
      }

      this.updateGuideHintBanner();
      this.updateRouteControlBarUI();
      this.renderFloor();

      if (typeof this.onSpeak === 'function') {
        const sLbl = `${chosen.start.floor} ${this.formatSectorLabel(chosen.start)}`;
        const eLbl = `${chosen.end.floor} ${this.formatSectorLabel(chosen.end)}`;
        this.onSpeak(`${this.curData.name} ${sLbl}에서 ${eLbl}까지 복도 경로를 안내합니다.`);
      }
    }

    switchTransitMode(mode) {
      const nextMode = mode === 'stairs' ? 'stairs' : 'elevator';
      this.routeMode = nextMode;
      this.stopPanelSimulation();

      if (this.isUsingSharedEngine()) {
        this.nav.stopIndoorSimulation();
        this.nav.selectRouteMode(nextMode, { speak: true });
        this.syncFromSharedEngine({ autoFollowFloor: false });
        return;
      }

      if (this.startId && this.endId) {
        const targetRoute = nextMode === 'stairs' ? this.dualPanelRoutes.stairs : this.dualPanelRoutes.elevator;
        if (targetRoute && targetRoute.ok) {
          this.curRoute = targetRoute;
          this.updateRouteControlBarUI();
          this.renderFloor();
          this.notify(nextMode === 'stairs' ? '🪜 계단 경로로 전환했습니다.' : '🛗 엘리베이터 경로로 전환했습니다.');
        } else {
          this.notify(nextMode === 'elevator' ? '이 층간 구간에는 연결된 엘리베이터가 없어 계단 경로를 유지합니다.' : '이 구간에는 계단 경로를 찾을 수 없습니다.');
        }
      }
    }

    updateRouteControlBarUI() {
      if (!this.dom.routeControlBar) return;

      const hasRoute = this.isUsingSharedEngine()
        ? Boolean(this.startId && this.endId && this.nav && this.nav.getActiveRoute())
        : Boolean(this.startId && this.endId && this.curRoute && this.curRoute.ok);

      if (!hasRoute) {
        this.dom.routeControlBar.classList.add('hidden');
        this.dom.routeControlBar.classList.remove('is-collapsed', 'is-dragging');
        this.dom.routeControlBar.style.transform = '';
        this.isRouteSheetCollapsed = false;
        this._lastRouteKey = null;
        if (this.dom.floorTransitionBar) this.dom.floorTransitionBar.classList.add('hidden');
        return;
      }

      const routeKey = `${this.curData ? this.curData.buildingId : ''}:${this.startId}->${this.endId}`;
      const isNewRoute = routeKey !== this._lastRouteKey;
      this._lastRouteKey = routeKey;
      if (isNewRoute) {
        this.isRouteSheetCollapsed = false;
      }

      this.dom.routeControlBar.classList.remove('hidden');

      let summaryTitle = '';
      let metricText = '';
      let isSameFloor = true;
      let stairsMin = 1;
      let elvMin = 1;
      let hasStairs = true;
      let hasElevator = true;
      let activeMode = this.routeMode;
      let routeFloors = [];
      let isSimRunning = false;

      if (this.isUsingSharedEngine()) {
        const activeRoute = this.nav.getActiveRoute();
        const rStairs = this.nav.dualRoutes.stairs;
        const rElv = this.nav.dualRoutes.elevator;
        const sLbl = `${activeRoute.startNode.floor} ${activeRoute.startNode.roomNumber || activeRoute.startNode.name}`;
        const eLbl = `${activeRoute.endNode.floor} ${activeRoute.endNode.roomNumber || activeRoute.endNode.name}`;
        summaryTitle = `${sLbl} → ${eLbl}`;
        isSameFloor = Boolean(activeRoute.isSameFloor);
        activeMode = this.nav.activeRouteMode === 'stairs' ? 'stairs' : 'elevator';
        hasStairs = Boolean(rStairs);
        hasElevator = Boolean(rElv);
        stairsMin = rStairs ? rStairs.estimatedMinutes : activeRoute.estimatedMinutes;
        elvMin = rElv ? rElv.estimatedMinutes : activeRoute.estimatedMinutes;
        const modeTag = isSameFloor ? '같은 층 직통' : (activeMode === 'stairs' ? '계단 우선' : '엘리베이터 우선');
        metricText = `약 ${activeRoute.estimatedMinutes}분 · ${activeRoute.totalDistanceMeters}m · ${modeTag}`;
        routeFloors = Array.from(new Set((activeRoute.floorSegments || []).map((s) => s.floor)));
        isSimRunning = Boolean(this.nav.isSimulating || this.nav.simPhase === 'waiting_floor_change');
      } else {
        const r = this.curRoute;
        const sLbl = this.formatFloorAndSector(r.start.floor, this.formatSectorLabel(r.start));
        const eLbl = this.formatFloorAndSector(r.end.floor, this.formatSectorLabel(r.end));
        summaryTitle = `${sLbl} → ${eLbl}`;
        isSameFloor = r.start.floor === r.end.floor;
        hasStairs = Boolean(this.dualPanelRoutes.stairs && this.dualPanelRoutes.stairs.ok);
        hasElevator = Boolean(this.dualPanelRoutes.elevator && this.dualPanelRoutes.elevator.ok);
        if (!isSameFloor) {
          if (!hasElevator && hasStairs) this.routeMode = 'stairs';
          else if (!hasStairs && hasElevator) this.routeMode = 'elevator';
        }
        activeMode = this.routeMode === 'stairs' ? 'stairs' : 'elevator';
        const curM = this.estimatePanelRouteMetrics(r, activeMode);
        const stM = hasStairs ? this.estimatePanelRouteMetrics(this.dualPanelRoutes.stairs, 'stairs') : null;
        const elM = hasElevator ? this.estimatePanelRouteMetrics(this.dualPanelRoutes.elevator, 'elevator') : null;
        stairsMin = stM ? stM.minutes : curM.minutes;
        elvMin = elM ? elM.minutes : curM.minutes;
        const modeTag = isSameFloor ? '같은 층 복도' : (activeMode === 'stairs' ? '계단 경로' : '엘리베이터 경로');
        metricText = `약 ${curM.minutes}분 · ${curM.meters}m · ${modeTag}`;
        routeFloors = Array.isArray(r.floors) ? r.floors : [r.start.floor];
        isSimRunning = Boolean(this.panelSimRunning || this.panelSimPhase === 'waiting_transfer');
      }

      if (this.dom.routeSummaryText) this.dom.routeSummaryText.textContent = summaryTitle;
      if (this.dom.routeMetricText) this.dom.routeMetricText.textContent = metricText;

      const bldgHasAnyElv = Boolean(
        this.curData &&
          Array.isArray(this.curData.verticalShafts) &&
          this.curData.verticalShafts.some((sh) => sh.type === 'elevator')
      );

      // 같은 층 이동 시 [계단 / 엘리베이터] 스위치 자동 숨김!
      if (this.dom.transitSwitchRow) {
        this.dom.transitSwitchRow.classList.toggle('hidden', isSameFloor);
      }
      if (this.dom.modeStairsBtn) {
        const isSt = hasStairs && activeMode === 'stairs';
        this.dom.modeStairsBtn.disabled = !isSameFloor && !hasStairs;
        this.dom.modeStairsBtn.classList.toggle('active', isSt);
        this.dom.modeStairsBtn.setAttribute('aria-selected', String(isSt));
        if (this.dom.modeStairsEta) this.dom.modeStairsEta.textContent = hasStairs ? `${stairsMin}분` : '미지원';
      }
      if (this.dom.modeElevatorBtn) {
        const isEl = hasElevator && activeMode !== 'stairs';
        this.dom.modeElevatorBtn.disabled = !isSameFloor && !hasElevator;
        this.dom.modeElevatorBtn.classList.toggle('active', isEl);
        this.dom.modeElevatorBtn.setAttribute('aria-selected', String(isEl));
        if (this.dom.modeElevatorEta) {
          this.dom.modeElevatorEta.textContent = hasElevator
            ? `${elvMin}분`
            : (bldgHasAnyElv ? '미연결' : '미설치');
        }
      }

      if (this.dom.simToggleBtn) {
        this.dom.simToggleBtn.classList.toggle('running', isSimRunning);
        this.dom.simToggleBtn.textContent = isSimRunning ? '■ 시뮬레이션 중지' : '▶ 이동 시뮬레이션';
      }

      this.renderRouteFloorChips({ ok: true, floors: routeFloors });
      this.setRouteSheetCollapsed(this.isRouteSheetCollapsed, { immediate: true });
    }

    renderRouteFloorChips(route) {
      if (!this.dom.routeFloorChips) return;
      this.dom.routeFloorChips.innerHTML = '';
      if (!route || !route.ok || !Array.isArray(route.floors) || route.floors.length <= 1) {
        return;
      }

      route.floors.forEach((fid, idx) => {
        const chip = document.createElement('button');
        chip.type = 'button';
        chip.className = `pm-route-floor-chip ${fid === this.curFloor ? 'active' : ''}`;
        chip.textContent = fid;
        chip.addEventListener('click', () => {
          this.curFloor = fid;
          this.resetViewTransform();
          this.renderFloor();
          this.renderRouteFloorChips(route);
        });
        this.dom.routeFloorChips.appendChild(chip);

        if (idx < route.floors.length - 1) {
          const arrow = document.createElement('span');
          arrow.className = 'pm-route-floor-arrow';
          arrow.textContent = '→';
          this.dom.routeFloorChips.appendChild(arrow);
        }
      });
    }

    // =========================================================================
    // [요구사항 3] 이동 시뮬레이션 (IT대학 공유 엔진 + 타 22개동 범용 시뮬레이터!)
    // =========================================================================
    toggleSimulation() {
      if (this.isUsingSharedEngine()) {
        const isRunning = this.nav.isSimulating || this.nav.simPhase === 'waiting_floor_change';
        if (isRunning) this.nav.stopIndoorSimulation();
        else this.nav.startIndoorSimulation();
        this.syncFromSharedEngine({ autoFollowFloor: true });
        return;
      }

      if (this.panelSimRunning || this.panelSimPhase === 'waiting_transfer') {
        this.stopPanelSimulation();
      } else {
        this.startPanelSimulation();
      }
    }

    startPanelSimulation() {
      if (!this.curRoute || !this.curRoute.ok) return;
      this.stopPanelSimulation();

      const floors = Array.isArray(this.curRoute.floors) && this.curRoute.floors.length
        ? this.curRoute.floors
        : [this.curRoute.start.floor];

      this.panelSimFloors = floors;
      this.panelSimFloorIdx = 0;
      this.panelSimRunning = true;
      this.panelSimPhase = 'walking';
      this.panelSimPendingTransfer = null;

      this.curFloor = floors[0];
      this.resetViewTransform();
      this.updateRouteControlBarUI();
      this.renderFloor();

      this.animateCurrentPanelFloorSegment();
    }

    animateCurrentPanelFloorSegment() {
      if (!this.panelSimRunning || !this.curRoute) return;
      const fid = this.panelSimFloors[this.panelSimFloorIdx];
      const pts = (this.curRoute.polylinesByFloor && this.curRoute.polylinesByFloor[fid]) || [];

      if (pts.length < 2) {
        this.onPanelFloorSegmentComplete();
        return;
      }

      const samples = [];
      for (let i = 0; i < pts.length - 1; i++) {
        const a = pts[i];
        const b = pts[i + 1];
        const dist = Math.hypot(b[0] - a[0], b[1] - a[1]);
        const steps = Math.max(4, Math.round(dist / 9));
        for (let s = 0; s < steps; s++) {
          const t = s / steps;
          samples.push({
            floor: fid,
            x: a[0] + (b[0] - a[0]) * t,
            y: a[1] + (b[1] - a[1]) * t,
          });
        }
      }
      const last = pts[pts.length - 1];
      samples.push({ floor: fid, x: last[0], y: last[1] });

      let idx = 0;
      this.panelSimTimer = setInterval(() => {
        if (!this.panelSimRunning || !this.isOpen) {
          this.stopPanelSimulation();
          return;
        }
        if (idx >= samples.length) {
          clearInterval(this.panelSimTimer);
          this.panelSimTimer = null;
          this.onPanelFloorSegmentComplete();
          return;
        }
        this.panelSimPos = samples[idx];
        const svgEl = this.dom.svgHost ? this.dom.svgHost.querySelector('svg') : null;
        if (svgEl) this.drawLiveGpsOverlayOnSvg(svgEl);
        idx += 1;
      }, 45);
    }

    onPanelFloorSegmentComplete() {
      if (this.panelSimFloorIdx < this.panelSimFloors.length - 1) {
        const fromFloor = this.panelSimFloors[this.panelSimFloorIdx];
        const toFloor = this.panelSimFloors[this.panelSimFloorIdx + 1];
        const tr = (this.curRoute.transfers || []).find((t) => t.fromFloor === fromFloor && t.toFloor === toFloor);
        const isElv = tr ? tr.type === 'elevator' : this.routeMode === 'elevator';
        const toKo = String(toFloor).replace('F', '층');
        const msg = isElv ? `엘리베이터를 타고 ${toKo}으로 이동하세요.` : `계단을 이용해 ${toKo}으로 이동하세요.`;

        this.panelSimPhase = 'waiting_transfer';
        this.panelSimPendingTransfer = { fromFloor, toFloor, msg };
        if (this.dom.floorTransitionBar && this.dom.floorTransitionMsg && this.dom.floorTransitionConfirmBtn) {
          this.dom.floorTransitionMsg.textContent = msg;
          this.dom.floorTransitionConfirmBtn.textContent = `${toKo} 이동 완료`;
          this.dom.floorTransitionBar.classList.remove('hidden');
        }
        if (typeof this.onSpeak === 'function') this.onSpeak(msg);
        return;
      }

      // 최종 목적지 도착!
      this.panelSimRunning = false;
      this.panelSimPhase = 'arrived';
      this.updateRouteControlBarUI();
      if (this.pendingCrossBuilding) {
        this.notify('🚪 출입구에 도착했습니다! [야외 경로 바로 보기]를 눌러 다음 건물로 이어가세요.');
      } else if (this.curRoute && this.curRoute.end) {
        const endLbl = `${this.curRoute.end.floor} ${this.formatSectorLabel(this.curRoute.end)}`;
        this.notify(`🎉 목적지 ${endLbl}에 도착했습니다!`);
        if (typeof this.onSpeak === 'function') this.onSpeak(`목적지 ${endLbl}에 도착했습니다.`);
      }
    }

    completePanelFloorTransition() {
      if (!this.panelSimPendingTransfer) return;
      const nextFloor = this.panelSimPendingTransfer.toFloor;
      this.panelSimPendingTransfer = null;
      if (this.dom.floorTransitionBar) this.dom.floorTransitionBar.classList.add('hidden');

      this.panelSimFloorIdx += 1;
      this.panelSimPhase = 'walking';
      this.curFloor = nextFloor;
      this.resetViewTransform();
      this.updateRouteControlBarUI();
      this.renderFloor();
      this.animateCurrentPanelFloorSegment();
    }

    stopPanelSimulation() {
      if (this.panelSimTimer) {
        clearInterval(this.panelSimTimer);
        this.panelSimTimer = null;
      }
      this.panelSimRunning = false;
      this.panelSimPhase = 'idle';
      this.panelSimPos = null;
      this.panelSimPendingTransfer = null;
      if (this.dom.floorTransitionBar) this.dom.floorTransitionBar.classList.add('hidden');
      this.updateRouteControlBarUI();
      const svgEl = this.dom.svgHost ? this.dom.svgHost.querySelector('svg') : null;
      if (svgEl) this.drawLiveGpsOverlayOnSvg(svgEl);
    }

    // =========================================================================
    // 층 선택 필 & SVG 렌더링
    // =========================================================================
    renderFloorPills(fids) {
      if (!this.dom.floorPills) return;
      this.dom.floorPills.innerHTML = '';
      fids.forEach((fid) => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'pm-floor-pill';
        btn.dataset.floor = fid;
        btn.innerHTML = `<span class="pm-fp-label">${fid}</span><span class="pm-fp-tag"></span>`;
        btn.addEventListener('click', () => {
          this.closeSectorPopover();
          this.curFloor = fid;
          this.resetViewTransform();
          if (this.isUsingSharedEngine()) {
            this.nav.currentFloor = fid;
            this.renderFloor();
            // [요구사항 4] 실내 GPS 실험 토글이 켜져 있을 때만 층 변경 시 자동 GPS 판별 실행!
            if (this.liveGpsEnabled && !this.nav.isSimulating) {
              this.nav.selectFloorAndAutoMatchRoom(fid, { showConfirm: true });
            }
            return;
          }
          this.renderFloor();
          if (this.liveGpsEnabled && !this.panelSimRunning) {
            this.locateOnCurrentFloorWithGps({ showConfirm: true });
          }
        });
        this.dom.floorPills.appendChild(btn);
      });
    }

    updateFloorPillBadges() {
      if (!this.dom.floorPills || !this.curData) return;
      const startSec = this.startId ? global.SuwonBuildingMap.findSector(this.curData, this.startId) : null;
      const endSec = this.endId ? global.SuwonBuildingMap.findSector(this.curData, this.endId) : null;
      const mainEntFl = this.getMainEntranceFloor(this.curData);

      this.dom.floorPills.querySelectorAll('.pm-floor-pill').forEach((pill) => {
        const fid = pill.dataset.floor;
        pill.classList.toggle('active', fid === this.curFloor);
        const tagEl = pill.querySelector('.pm-fp-tag');
        if (!tagEl) return;
        const isStartFl = startSec && startSec.floor === fid;
        const isEndFl = endSec && endSec.floor === fid;
        const isRouteFl =
          this.curRoute &&
          this.curRoute.ok &&
          Array.isArray(this.curRoute.floors) &&
          this.curRoute.floors.includes(fid);

        pill.classList.toggle('in-route', Boolean(isRouteFl));
        if (isStartFl && isEndFl) {
          tagEl.textContent = '출·도착';
          tagEl.className = 'pm-fp-tag both';
        } else if (isStartFl) {
          tagEl.textContent = '출발';
          tagEl.className = 'pm-fp-tag start';
        } else if (isEndFl) {
          tagEl.textContent = '도착';
          tagEl.className = 'pm-fp-tag end';
        } else if (fid === mainEntFl) {
          tagEl.textContent = '주입구';
          tagEl.className = 'pm-fp-tag entrance';
        } else {
          tagEl.textContent = '';
          tagEl.className = 'pm-fp-tag';
        }
      });
    }

    renderFloor() {
      if (!this.curData || !this.curFloor || !this.dom.svgHost) return;
      const fl = global.SuwonBuildingMap.getFloor(this.curData, this.curFloor);
      if (!fl) return;

      if (this.dom.floorSummary) {
        this.dom.floorSummary.textContent = fl.summary || fl.label || this.curFloor;
      }
      if (this.dom.statusText) {
        this.dom.statusText.textContent = `${this.curFloor} 도면`;
      }

      this.updateFloorPillBadges();

      const svgEl = global.SuwonBuildingMap.render(this.dom.svgHost, this.curData, this.curFloor, {
        startSectorId: this.startId,
        endSectorId: this.endId,
        showRoomLabels: this.dom.chkLabels ? Boolean(this.dom.chkLabels.checked) : true,
        showCorridorGraph: Boolean(this.dom.chkGraph && this.dom.chkGraph.checked),
        route: this.isUsingSharedEngine() ? null : this.curRoute,
        onSectorClick: (sec) => {
          if (this._suppressNextClick) return;
          this.handleSectorPick(sec);
        },
      });

      if (this.isUsingSharedEngine() && this.startId && this.endId) {
        this.drawSharedEngineRouteOverlay(svgEl);
      }
      this.drawLiveGpsOverlayOnSvg(svgEl);
    }

    // =========================================================================
    // IT대학 단일 엔진(IndoorNavigator) 좌표 매핑 & 60fps 동기화
    // =========================================================================
    navXYToPanelSvg(xPct, yPct, floorId) {
      const fl = this.curData
        ? global.SuwonBuildingMap.getFloor(this.curData, floorId || this.curFloor)
        : null;
      const vw = (fl && fl.viewBox && fl.viewBox[2]) || 1140;
      const vh = (fl && fl.viewBox && fl.viewBox[3]) || 930;
      return {
        x: (Number(xPct) / 100) * vw,
        y: (Number(yPct) / 100) * vh,
      };
    }

    resolvePanelSectorForNavNode(navNode) {
      if (!navNode || !this.curData) return null;
      const byId = global.SuwonBuildingMap.findSector(this.curData, navNode.id);
      if (byId) return byId;

      if (navNode.roomNumber) {
        const norm = String(navNode.roomNumber).replace(/호$/, '').trim();
        const floorSecs = global.SuwonBuildingMap.listSectors(this.curData, navNode.floor, { excludeVoids: true });
        const matched = floorSecs.find(
          (s) => s.roomNumber && String(s.roomNumber).replace(/호$/, '').trim() === norm
        );
        if (matched) return matched;
      }

      const pt = this.navXYToPanelSvg(navNode.x, navNode.y, navNode.floor);
      const floorSecs = global.SuwonBuildingMap.listSectors(this.curData, navNode.floor, { excludeVoids: true });
      let best = null;
      let bestDist = Infinity;
      floorSecs.forEach((s) => {
        if (!s.center) return;
        const d = Math.hypot(s.center[0] - pt.x, s.center[1] - pt.y);
        if (d < bestDist) {
          bestDist = d;
          best = s;
        }
      });
      return bestDist < 120 ? best : null;
    }

    resolveNavNodeIdForPanelSector(sec) {
      if (!sec || !this.nav || !this.nav.data) return null;
      if (this.nav.data.nodes[sec.id]) return sec.id;

      if (sec.roomNumber) {
        const norm = String(sec.roomNumber).replace(/호$/, '').trim();
        const byNum = Object.values(this.nav.data.nodes).find(
          (n) =>
            n.floor === sec.floor &&
            n.roomNumber &&
            String(n.roomNumber).replace(/호$/, '').trim() === norm
        );
        if (byNum) return byNum.id;
      }

      const fl = global.SuwonBuildingMap.getFloor(this.curData, sec.floor);
      const vw = (fl && fl.viewBox && fl.viewBox[2]) || 1140;
      const vh = (fl && fl.viewBox && fl.viewBox[3]) || 930;
      const xPct = (sec.center[0] / vw) * 100;
      const yPct = (sec.center[1] / vh) * 100;

      if (sec.type === 'entrance') {
        let bestEnt = null;
        let bestD = Infinity;
        (this.nav.data.entrances || []).forEach((ent) => {
          const n = this.nav.data.nodes[ent.nodeId];
          if (!n || n.floor !== sec.floor) return;
          const d = Math.hypot(n.x - xPct, n.y - yPct);
          if (d < bestD) {
            bestD = d;
            bestEnt = ent;
          }
        });
        if (bestEnt) return bestEnt.nodeId;
      }

      const candidates = Object.values(this.nav.data.nodes).filter(
        (n) => n.floor === sec.floor && n.type === 'classroom'
      );
      let bestNode = null;
      let minD = Infinity;
      candidates.forEach((n) => {
        const d = Math.hypot(n.x - xPct, n.y - yPct);
        if (d < minD) {
          minD = d;
          bestNode = n;
        }
      });
      return bestNode ? bestNode.id : null;
    }

    syncFromSharedEngine(options = {}) {
      if (!this.isUsingSharedEngine()) return;
      if (options.clearUnrequestedRoute) {
        this.startId = null;
        this.endId = null;
        this.curRoute = null;
        this.updateGuideHintBanner();
        this.updateRouteControlBarUI();
        this.renderFloor();
        return;
      }

      const activeRoute = this.nav.getActiveRoute();
      if (activeRoute) {
        const startSec = this.resolvePanelSectorForNavNode(activeRoute.startNode);
        const endSec = this.resolvePanelSectorForNavNode(activeRoute.endNode);
        this.startId = startSec ? startSec.id : activeRoute.startNode.id;
        this.endId = endSec ? endSec.id : activeRoute.endNode.id;
        this.routeMode = this.nav.activeRouteMode === 'stairs' ? 'stairs' : 'elevator';

        // 2단 검색창 엔드포인트 동기화 (타 건물 연속 경로 진행 중일 때는 목적지 타 건물 정보 보존!)
        this.originEndpoint = startSec
          ? this.makeEndpointFromSector(this.curData, startSec)
          : this.makeEndpointFromBuildingMeta(this.curData.buildingId, this.curData.name, {
              sectorId: activeRoute.startNode.id,
              floorId: activeRoute.startNode.floor,
              roomQuery: activeRoute.startNode.roomNumber || activeRoute.startNode.name,
            });
        if (!this.pendingCrossBuilding) {
          this.destEndpoint = endSec
            ? this.makeEndpointFromSector(this.curData, endSec)
            : this.makeEndpointFromBuildingMeta(this.curData.buildingId, this.curData.name, {
                sectorId: activeRoute.endNode.id,
                floorId: activeRoute.endNode.floor,
                roomQuery: activeRoute.endNode.roomNumber || activeRoute.endNode.name,
              });
        }

        const floors = Array.from(new Set((activeRoute.floorSegments || []).map((s) => s.floor)));
        this.curRoute = { ok: true, floors };

        if (options.autoFollowFloor) {
          const followFloor =
            (this.nav.isSimulating && this.nav.userMarkerPos && this.nav.userMarkerPos.floor) ||
            (activeRoute.startNode && activeRoute.startNode.floor) ||
            this.curFloor;
          if (followFloor && followFloor !== this.curFloor) {
            this.curFloor = followFloor;
          }
        }
      }

      this.syncSharedTransitionBarUI();
      this.renderSharedGpsConfirmBanner();
      this.updateSearchHeaderMode();
      this.updateGuideHintBanner();
      this.updateRouteControlBarUI();
      this.renderFloor();
    }

    onSharedEngineTick(meta) {
      const now = Date.now();
      const isImmediate = Boolean(meta && meta.immediate);
      if (!isImmediate && now - this._lastTickRenderAt < 40) return;
      this._lastTickRenderAt = now;

      const pos = this.nav.userMarkerPos;
      if (pos && pos.floor && pos.floor !== this.curFloor && this.nav.isSimulating) {
        this.curFloor = pos.floor;
        this.syncFromSharedEngine({ autoFollowFloor: false });
        return;
      }

      const svgEl = this.dom.svgHost ? this.dom.svgHost.querySelector('svg') : null;
      if (svgEl) {
        if (this.startId && this.endId) this.drawSharedEngineRouteOverlay(svgEl);
        this.drawLiveGpsOverlayOnSvg(svgEl);
      }
      this.syncSharedTransitionBarUI();
      this.updateRouteControlBarUI();
    }

    syncSharedTransitionBarUI() {
      if (!this.dom.floorTransitionBar || !this.isUsingSharedEngine()) return;
      const vt = this.nav.pendingVerticalTransition;
      if (this.nav.simPhase === 'waiting_floor_change' && vt) {
        if (this.dom.floorTransitionMsg) this.dom.floorTransitionMsg.textContent = vt.ttsPrompt;
        if (this.dom.floorTransitionConfirmBtn) {
          this.dom.floorTransitionConfirmBtn.textContent =
            vt.buttonLabel || `${vt.toFloor.replace('F', '층')} 이동 완료`;
        }
        this.dom.floorTransitionBar.classList.remove('hidden');
      } else {
        this.dom.floorTransitionBar.classList.add('hidden');
      }
    }

    drawSharedEngineRouteOverlay(svgEl) {
      if (!svgEl || !this.isUsingSharedEngine()) return;
      const old = svgEl.querySelector('#layer-route');
      if (old && old.parentNode) old.parentNode.removeChild(old);

      const activeRoute = this.nav.getActiveRoute();
      if (!activeRoute) return;

      const SVG_NS = 'http://www.w3.org/2000/svg';
      const mk = (tag, attrs, text) => {
        const el = document.createElementNS(SVG_NS, tag);
        Object.keys(attrs || {}).forEach((k) => el.setAttribute(k, String(attrs[k])));
        if (text !== undefined) el.textContent = text;
        return el;
      };

      const layer = mk('g', { id: 'layer-route', 'pointer-events': 'none' });
      const seg = (activeRoute.floorSegments || []).find((s) => s.floor === this.curFloor);

      if (seg && Array.isArray(seg.nodes) && seg.nodes.length >= 2) {
        const fullOrtho = this.nav.ensureOrthogonalPoints(seg.nodes);
        const isDepartureDone =
          !activeRoute.isSameFloor &&
          this.curFloor === activeRoute.startNode.floor &&
          (this.nav.simPhase === 'walking_to_room' || this.nav.simPhase === 'arrived');

        const ptsPct = isDepartureDone
          ? fullOrtho
          : this.nav.getTrimmedOrthogonalPoints(fullOrtho, true, this.curFloor);
        const ptsSvg = ptsPct.map((p) => this.navXYToPanelSvg(p.x, p.y, this.curFloor));
        const ptsAttr = ptsSvg.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ');

        if (isDepartureDone) {
          layer.appendChild(
            mk('polyline', {
              points: ptsAttr,
              fill: 'none',
              stroke: '#94a3b8',
              'stroke-width': 5,
              'stroke-dasharray': '10 8',
              'stroke-linecap': 'round',
              'stroke-linejoin': 'round',
              opacity: 0.65,
            })
          );
        } else {
          const lineColor = this.nav.activeRouteMode === 'stairs' ? '#16a34a' : '#0068ff';
          layer.appendChild(
            mk('polyline', {
              points: ptsAttr,
              fill: 'none',
              stroke: '#ffffff',
              'stroke-width': 10,
              'stroke-linecap': 'round',
              'stroke-linejoin': 'round',
              opacity: 0.94,
            })
          );
          layer.appendChild(
            mk('polyline', {
              points: ptsAttr,
              fill: 'none',
              stroke: lineColor,
              'stroke-width': 5.6,
              'stroke-linecap': 'round',
              'stroke-linejoin': 'round',
            })
          );

          let lastArrow = null;
          for (let i = 0; i < ptsSvg.length - 1; i++) {
            const a = ptsSvg[i];
            const b = ptsSvg[i + 1];
            const segLen = Math.hypot(b.x - a.x, b.y - a.y);
            if (segLen < 42) continue;
            const mx = (a.x + b.x) / 2;
            const my = (a.y + b.y) / 2;
            if (lastArrow && Math.hypot(mx - lastArrow.x, my - lastArrow.y) < 75) continue;
            lastArrow = { x: mx, y: my };
            const ang = (Math.atan2(b.y - a.y, b.x - a.x) * 180) / Math.PI;
            const ag = mk('g', {
              transform: `translate(${mx.toFixed(1)},${my.toFixed(1)}) rotate(${ang.toFixed(1)})`,
            });
            ag.appendChild(mk('circle', { cx: 0, cy: 0, r: 8, fill: lineColor, stroke: '#ffffff', 'stroke-width': 1.8 }));
            ag.appendChild(mk('path', { d: 'M -2.5 -3.5 L 3.2 0 L -2.5 3.5', fill: 'none', stroke: '#ffffff', 'stroke-width': 2.1, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }));
            layer.appendChild(ag);
          }
        }
      }

      const vt = activeRoute.verticalTransition;
      if (vt && (vt.fromFloor === this.curFloor || vt.toFloor === this.curFloor)) {
        const isFrom = vt.fromFloor === this.curFloor;
        const vNode = isFrom ? vt.departureNode : vt.arrivalNode;
        if (vNode) {
          const vp = this.navXYToPanelSvg(vNode.x, vNode.y, this.curFloor);
          const bg = mk('g', { transform: `translate(${vp.x.toFixed(1)},${vp.y.toFixed(1)})` });
          const labelTxt = isFrom
            ? `${vt.transitType === 'elevator' ? 'ELV' : '계단'} → ${vt.toFloor}`
            : `${vt.fromFloor} → ${vt.toFloor}`;
          bg.appendChild(mk('rect', { x: -38, y: -26, width: 76, height: 20, rx: 7, fill: '#08386b', stroke: '#ffffff', 'stroke-width': 1.6 }));
          bg.appendChild(mk('text', { x: 0, y: -12.5, 'text-anchor': 'middle', 'font-size': 10.5, 'font-weight': 800, fill: '#ffffff', 'font-family': 'Pretendard, Noto Sans KR, sans-serif' }, labelTxt));
          layer.appendChild(bg);
        }
      }

      const appendPin = (node, label, fill) => {
        if (!node || node.floor !== this.curFloor) return;
        const p = this.navXYToPanelSvg(node.x, node.y, this.curFloor);
        const pg = mk('g', { transform: `translate(${p.x.toFixed(1)},${p.y.toFixed(1)})` });
        pg.appendChild(mk('circle', { cx: 0, cy: 0, r: 5.5, fill: '#ffffff', stroke: fill, 'stroke-width': 2.5 }));
        pg.appendChild(mk('path', { d: 'M 0 -4 C -11 -16, -14 -29, 0 -36 C 14 -29, 11 -16, 0 -4 Z', fill, stroke: '#ffffff', 'stroke-width': 1.8 }));
        pg.appendChild(mk('text', { x: 0, y: -20, 'text-anchor': 'middle', 'font-size': 10, 'font-weight': 800, fill: '#ffffff', 'font-family': 'Pretendard, Noto Sans KR, sans-serif' }, label));
        layer.appendChild(pg);
      };

      appendPin(activeRoute.startNode, '출발', '#0284c7');
      appendPin(activeRoute.endNode, '도착', '#1d4ed8');

      const gpsLayer = svgEl.querySelector('#layer-live-gps');
      if (gpsLayer && gpsLayer.parentNode === svgEl) svgEl.insertBefore(layer, gpsLayer);
      else svgEl.appendChild(layer);
    }

    // =========================================================================
    // [요구사항 4] 실내 GPS (실험 기능) 토글 ON/OFF & 2단계 오차 보정 보존
    // =========================================================================
    updateGpsToggleBtnUI() {
      if (!this.dom.gpsLocateBtn) return;
      this.dom.gpsLocateBtn.classList.toggle('active', Boolean(this.liveGpsEnabled));
      this.dom.gpsLocateBtn.setAttribute('aria-pressed', String(Boolean(this.liveGpsEnabled)));
      this.dom.gpsLocateBtn.textContent = this.liveGpsEnabled
        ? '📡 실내 GPS ON'
        : '📡 실내 GPS';
    }

    toggleExperimentalIndoorGps() {
      this.liveGpsEnabled = !this.liveGpsEnabled;
      this.updateGpsToggleBtnUI();

      if (!this.liveGpsEnabled) {
        this.liveGpsPos = null;
        if (this.nav) {
          this.nav.isRealGpsNavigating = false;
          this.nav.dismissGpsConfirm();
        }
        this.hidePmConfirmBanner();
        const svgEl = this.dom.svgHost ? this.dom.svgHost.querySelector('svg') : null;
        if (svgEl) this.drawLiveGpsOverlayOnSvg(svgEl);
        this.notify('📡 실내 GPS 추적을 껐습니다.');
        return;
      }

      // 실내 GPS ON: 기존 실내 GPS 판별 + 2단계 오차 보정 실행
      this.notify('📡 실내 GPS를 켰습니다. 현재 층 기준 대략 위치를 탐색합니다.');
      if (this.isUsingSharedEngine()) {
        const rawGps = this.nav.getLatestGpsSample();
        if (rawGps && Number.isFinite(rawGps.lat)) {
          this.nav.selectFloorAndAutoMatchRoom(this.curFloor || '3F', { showConfirm: true, rawGps });
        } else {
          this.nav.requestFreshGpsAndMatch(this.curFloor || '3F');
        }
      } else {
        this.locateOnCurrentFloorWithGps({ showConfirm: true });
      }
    }

    drawLiveGpsOverlayOnSvg(svgEl) {
      if (!svgEl || !this.curData) return;
      const old = svgEl.querySelector('#layer-live-gps');
      if (old && old.parentNode) old.parentNode.removeChild(old);

      let markerXY = null;
      let badgeLabel = '내 위치';

      if (this.isUsingSharedEngine()) {
        const navPos = this.nav.userMarkerPos;
        const simActive =
          this.nav.isSimulating ||
          this.nav.simPhase === 'waiting_floor_change' ||
          this.nav.simPhase === 'arrived';
        if (navPos && navPos.floor === this.curFloor && (simActive || this.liveGpsEnabled)) {
          markerXY = this.navXYToPanelSvg(navPos.x, navPos.y, this.curFloor);
          badgeLabel = simActive ? '이동 중' : '내 위치';
        }
      } else {
        const simActive =
          (this.panelSimRunning || this.panelSimPhase === 'waiting_transfer' || this.panelSimPhase === 'arrived') &&
          this.panelSimPos &&
          this.panelSimPos.floor === this.curFloor;
        if (simActive) {
          markerXY = { x: this.panelSimPos.x, y: this.panelSimPos.y };
          badgeLabel = '이동 중';
        } else if (
          this.liveGpsEnabled &&
          this.liveGpsPos &&
          this.liveGpsPos.buildingId === this.curData.buildingId &&
          this.liveGpsPos.floor === this.curFloor
        ) {
          markerXY = { x: this.liveGpsPos.x, y: this.liveGpsPos.y };
          badgeLabel = '내 위치';
        }
      }

      if (!markerXY) return;

      const SVG_NS = 'http://www.w3.org/2000/svg';
      const mk = (tag, attrs, text) => {
        const el = document.createElementNS(SVG_NS, tag);
        Object.keys(attrs || {}).forEach((k) => el.setAttribute(k, String(attrs[k])));
        if (text !== undefined) el.textContent = text;
        return el;
      };

      const g = mk('g', {
        id: 'layer-live-gps',
        transform: `translate(${markerXY.x.toFixed(1)}, ${markerXY.y.toFixed(1)})`,
        'pointer-events': 'none',
      });
      g.appendChild(mk('circle', { cx: 0, cy: 0, r: 24, fill: '#0068ff', opacity: 0.22 }));
      g.appendChild(mk('circle', { cx: 0, cy: 0, r: 10.5, fill: '#0068ff', stroke: '#ffffff', 'stroke-width': 3.5 }));
      g.appendChild(mk('rect', { x: -28, y: -36, width: 56, height: 19, rx: 9.5, fill: '#0068ff', stroke: '#ffffff', 'stroke-width': 1.8 }));
      g.appendChild(mk('text', { x: 0, y: -23, 'text-anchor': 'middle', 'font-size': 11, 'font-weight': 800, fill: '#ffffff', 'font-family': 'Pretendard, Noto Sans KR, sans-serif' }, badgeLabel));
      svgEl.appendChild(g);
    }

    getLatestRawGps() {
      if (global.IndoorGpsEngine && global.IndoorGpsEngine.getLastRawGps()) {
        return global.IndoorGpsEngine.getLastRawGps();
      }
      if (typeof this.onGetCurrentGps === 'function') {
        const s = this.onGetCurrentGps();
        if (s && Number.isFinite(s.lat) && Number.isFinite(s.lng)) return s;
      }
      return null;
    }

    updateLiveGpsPosition(rawLat, rawLng, meta = {}) {
      // [요구사항 4] 실내 GPS 실험 기능이 켜져 있을 때만 동작!
      if (!this.isOpen || !this.liveGpsEnabled || !this.curData || !this.curFloor || !global.IndoorGpsEngine) return;
      if (!Number.isFinite(rawLat) || !Number.isFinite(rawLng)) return;

      const fl = global.SuwonBuildingMap.getFloor(this.curData, this.curFloor);
      if (!fl) return;

      const mapped = global.IndoorGpsEngine.gpsToPanelSvgXY(this.curData.buildingId, fl, rawLat, rawLng);
      const snapped = global.IndoorGpsEngine.snapAndSmoothPanelPosition(
        this.curData.buildingId,
        fl,
        mapped.x,
        mapped.y,
        {
          alpha: 0.34,
          rawLat,
          rawLng,
          speed: meta && meta.speed !== undefined ? meta.speed : undefined,
          accuracy: meta && meta.accuracy !== undefined ? meta.accuracy : undefined,
          timestamp: meta && meta.timestamp ? meta.timestamp : Date.now(),
          instant: Boolean(meta && meta.instant),
        }
      );

      this.liveGpsPos = {
        buildingId: this.curData.buildingId,
        floor: this.curFloor,
        x: snapped.x,
        y: snapped.y,
        snappedTo: snapped.snappedTo,
        isStationary: Boolean(snapped.isStationary),
      };

      const svgEl = this.dom.svgHost ? this.dom.svgHost.querySelector('svg') : null;
      if (svgEl) this.drawLiveGpsOverlayOnSvg(svgEl);
    }

    renderSharedGpsConfirmBanner() {
      if (!this.dom.gpsConfirmBanner || !this.nav) return;
      if (!this.liveGpsEnabled) {
        this.dom.gpsConfirmBanner.classList.add('hidden');
        return;
      }
      const st = this.nav.gpsConfirmState || { stage: 0, room: null, nearbyRooms: [] };
      if (!st.stage || st.stage === 0 || !st.room) {
        this.dom.gpsConfirmBanner.classList.add('hidden');
        return;
      }

      const bld = this.nav.data.buildingName || 'IT대학';
      const floorKo = String(st.room.floor || this.curFloor || '3F').replace('F', '층');
      const roomLabel = st.room.roomNumber || st.room.name;
      this.dom.gpsConfirmBanner.classList.remove('hidden');

      if (st.stage === 1) {
        if (this.dom.gpsConfirmQuestion) {
          this.dom.gpsConfirmQuestion.textContent = `📍 현재 위치가 [${bld} ${floorKo} ${roomLabel}]가 맞나요?`;
        }
        if (this.dom.gpsConfirmStep1) this.dom.gpsConfirmStep1.classList.remove('hidden');
        if (this.dom.gpsConfirmStep2) this.dom.gpsConfirmStep2.classList.add('hidden');
        return;
      }

      if (st.stage === 2 && this.dom.gpsNearbyList) {
        if (this.dom.gpsConfirmStep1) this.dom.gpsConfirmStep1.classList.add('hidden');
        if (this.dom.gpsConfirmStep2) this.dom.gpsConfirmStep2.classList.remove('hidden');
        this.dom.gpsNearbyList.innerHTML = '';
        (st.nearbyRooms || []).forEach((room) => {
          const btn = document.createElement('button');
          btn.type = 'button';
          btn.className = 'igc-nearby-chip';
          btn.dataset.nearbyRoomId = room.id;
          btn.textContent = room.roomNumber || room.name;
          btn.addEventListener('click', () => this.nav.applyCalibratedRoomSelection(room));
          this.dom.gpsNearbyList.appendChild(btn);
        });
        const outdoorBtn = document.createElement('button');
        outdoorBtn.type = 'button';
        outdoorBtn.className = 'igc-nearby-chip outdoor';
        outdoorBtn.textContent = '🌳 외부 (건물 밖)';
        outdoorBtn.addEventListener('click', () => {
          this.liveGpsEnabled = false;
          this.close({ silent: true, skipNavClose: true });
          this.nav.switchToOutdoorFromCalibration();
        });
        this.dom.gpsNearbyList.appendChild(outdoorBtn);
      }
    }

    locateOnCurrentFloorWithGps(options = {}) {
      if (!this.curData || !this.curFloor || !global.IndoorGpsEngine) return;
      const fl = global.SuwonBuildingMap.getFloor(this.curData, this.curFloor);
      if (!fl) return;

      const rawGps = options.rawGps || this.getLatestRawGps();
      const b = global.IndoorGpsEngine.getFloorShellBounds(fl);
      let rawX = (b.minX + b.maxX) / 2;
      let rawY = (b.minY + b.maxY) / 2;

      if (rawGps && Number.isFinite(rawGps.lat) && Number.isFinite(rawGps.lng)) {
        const mapped = global.IndoorGpsEngine.gpsToPanelSvgXY(this.curData.buildingId, fl, rawGps.lat, rawGps.lng);
        rawX = mapped.x;
        rawY = mapped.y;
      }

      const snapped = global.IndoorGpsEngine.snapAndSmoothPanelPosition(
        this.curData.buildingId,
        fl,
        rawX,
        rawY,
        { instant: true, rawLat: rawGps?.lat, rawLng: rawGps?.lng }
      );
      const nearest = global.IndoorGpsEngine.findNearestPanelSectors(fl, snapped.x, snapped.y, 5);
      if (!nearest.length) return;

      const topSector = nearest[0].sector;
      this.pendingAutoSector = topSector;
      this.pendingMappedXY = { x: snapped.x, y: snapped.y, floor: this.curFloor };
      this.startId = topSector.id;
      this.originEndpoint = this.makeEndpointFromSector(this.curData, topSector);
      this.liveGpsPos = {
        buildingId: this.curData.buildingId,
        floor: this.curFloor,
        x: topSector.center[0],
        y: topSector.center[1],
        snappedTo: 'auto',
      };

      this.updateSearchHeaderMode({ forceSyncInputs: true });
      if (this.endId && this.endId !== this.startId) {
        this.computePanelDualRoutesAndRender();
      } else {
        this.updateGuideHintBanner();
        this.renderFloor();
      }
      if (options.showConfirm !== false) {
        this.showPmConfirmStep1(topSector);
      }
    }

    showPmConfirmStep1(sector) {
      if (!this.dom.gpsConfirmBanner || !sector || !this.curData) return;
      const floorKo = String(sector.floor || this.curFloor).replace('F', '층');
      const secLabel = this.formatSectorLabel(sector);
      if (this.dom.gpsConfirmQuestion) {
        this.dom.gpsConfirmQuestion.textContent = `📍 현재 위치가 [${this.curData.name} ${floorKo} ${secLabel}]가 맞나요?`;
      }
      if (this.dom.gpsConfirmStep1) this.dom.gpsConfirmStep1.classList.remove('hidden');
      if (this.dom.gpsConfirmStep2) this.dom.gpsConfirmStep2.classList.add('hidden');
      this.dom.gpsConfirmBanner.classList.remove('hidden');
    }

    handlePmConfirmYes() {
      const sec = this.pendingAutoSector;
      if (sec && this.curData && global.IndoorGpsEngine) {
        global.IndoorGpsEngine.setConfirmedLocation(this.curData.buildingId, {
          floorId: sec.floor,
          roomId: sec.id,
          roomNumber: sec.roomNumber || sec.shortLabel || sec.name,
          roomName: sec.name || sec.id,
        });
        this.originEndpoint = this.makeEndpointFromSector(this.curData, sec);
        this.updateSearchHeaderMode({ forceSyncInputs: true });
      }
      this.hidePmConfirmBanner();
      if (sec) this.notify(`✅ 현재 위치를 [${this.curData.name} ${sec.floor} ${this.formatSectorLabel(sec)}]로 확정했습니다.`);
    }

    showPmConfirmStep2() {
      if (!this.dom.gpsConfirmStep2 || !this.dom.gpsNearbyList || !this.curData || !global.IndoorGpsEngine) return;
      const fl = global.SuwonBuildingMap.getFloor(this.curData, this.curFloor);
      if (!fl) return;
      const rx = this.pendingMappedXY ? this.pendingMappedXY.x : (this.pendingAutoSector ? this.pendingAutoSector.center[0] : 500);
      const ry = this.pendingMappedXY ? this.pendingMappedXY.y : (this.pendingAutoSector ? this.pendingAutoSector.center[1] : 400);
      const nearest = global.IndoorGpsEngine.findNearestPanelSectors(fl, rx, ry, 6);
      const rejectedId = this.pendingAutoSector ? this.pendingAutoSector.id : null;
      const candidates = nearest.filter((x) => x.sector.id !== rejectedId).slice(0, 4);

      this.dom.gpsNearbyList.innerHTML = '';
      candidates.forEach(({ sector }) => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'igc-nearby-chip';
        btn.textContent = this.formatSectorLabel(sector);
        btn.addEventListener('click', () => {
          const rawGps = this.getLatestRawGps();
          global.IndoorGpsEngine.calibrateToPanelSector(this.curData.buildingId, fl, sector, rawGps?.lat, rawGps?.lng);
          this.pendingAutoSector = sector;
          this.startId = sector.id;
          this.originEndpoint = this.makeEndpointFromSector(this.curData, sector);
          this.liveGpsPos = { buildingId: this.curData.buildingId, floor: this.curFloor, x: sector.center[0], y: sector.center[1], snappedTo: 'calibrated' };
          this.hidePmConfirmBanner();
          this.updateSearchHeaderMode({ forceSyncInputs: true });
          if (this.endId && this.endId !== this.startId) this.computePanelDualRoutesAndRender();
          else {
            this.updateGuideHintBanner();
            this.renderFloor();
          }
          this.notify(`📍 GPS 보정 완료: [${this.curData.name} ${this.curFloor} ${this.formatSectorLabel(sector)}]`);
        });
        this.dom.gpsNearbyList.appendChild(btn);
      });

      const outdoorBtn = document.createElement('button');
      outdoorBtn.type = 'button';
      outdoorBtn.className = 'igc-nearby-chip outdoor';
      outdoorBtn.textContent = '🌳 외부 (건물 밖)';
      outdoorBtn.addEventListener('click', () => {
        const campusId = PanelMapIndoorController.resolveCampusBuildingId(this.curData.buildingId);
        global.IndoorGpsEngine.clearOffset(this.curData.buildingId);
        this.liveGpsEnabled = false;
        this.liveGpsPos = null;
        this.hidePmConfirmBanner();
        this.close({ silent: true });
        if (typeof this.onSwitchToOutdoorGuidance === 'function' && campusId) {
          this.onSwitchToOutdoorGuidance(campusId);
        }
      });
      this.dom.gpsNearbyList.appendChild(outdoorBtn);

      if (this.dom.gpsConfirmStep1) this.dom.gpsConfirmStep1.classList.add('hidden');
      this.dom.gpsConfirmStep2.classList.remove('hidden');
    }

    hidePmConfirmBanner() {
      if (this.dom.gpsConfirmBanner) this.dom.gpsConfirmBanner.classList.add('hidden');
    }

    notify(msg) {
      if (typeof this.onShowToast === 'function') this.onShowToast(msg);
    }

    escapeHtml(str) {
      return String(str || '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;');
    }
  }

  global.PanelMapIndoorController = PanelMapIndoorController;
})(window);

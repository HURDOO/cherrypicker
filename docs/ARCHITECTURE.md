# Cherrypicker 아키텍처

## 1. 상태

- 상태: 현재 구현 기준, 비공개 베타 보완 예정 항목 포함
- 기준일: 2026-09-07
- 제품 요구사항: `docs/SPEC.md`
- 수집 정책: `docs/card-benefit-source-policy.md`, `docs/promotion-source-policy.md`

표시가 없는 내용은 현재 구현이다. `예정`으로 표시한 내용은 `docs/TASKS.md`의 해당 작업이 완료되기 전까지 구현된 기능으로 간주하지 않는다.

## 2. 선택한 기술 스택과 이유

| 영역 | 기술 | 선택 이유 |
| --- | --- | --- |
| 웹 앱 | Next.js 16 App Router, React 19, TypeScript | 사용자 UI, 공개·인증 API와 관리자 도구를 하나의 배포 단위로 유지한다. |
| UI | Tailwind CSS 4, lucide-react, dnd-kit | 모바일 우선 화면, 반응형 스타일과 정렬 UI를 현재 패턴으로 유지한다. |
| 클라이언트 상태 | Zustand | 카탈로그와 개인 workspace를 결합한 현재 화면 상태를 간결하게 공유한다. |
| 로컬 저장 | IndexedDB | 로그인 없는 개인 workspace, 카탈로그 캐시와 동기화 outbox를 origin별로 보존한다. |
| 서버 데이터 | SQLite, better-sqlite3, Drizzle ORM | 단일 앱 프로세스의 공용 카탈로그·관리 데이터와 선택적 계정 데이터를 단순하게 운영한다. |
| 인증 | Better Auth | 일반 사용을 강제하지 않으면서 계정 백업·동기화와 관리자 경계를 제공한다. |
| AI 구조화 | OpenAI Responses API, Zod·JSON Schema | 공개 공식 문서를 혜택 인벤토리와 정형 후보로 변환하되, schema·근거·검수 게이트와 분리한다. |
| 검증 | ESLint, Vitest, Next production build | 정적 문제, 도메인 회귀와 프로덕션 통합 문제를 단계별로 확인한다. |
| 배포 | OCI 이미지, GHCR, deployd 관리형 Raspberry Pi | 읽기 전용 루트 파일시스템, 영속 `/data`, health check와 immutable image 롤백을 사용한다. |

Node.js 22 이상과 npm lockfile이 로컬 기준이며, 현재 운영 이미지는 Node.js 24를 사용한다. `better-sqlite3`는 네이티브 모듈이므로 타겟 OS·CPU에서 의존성을 설치한다.

## 3. 시스템 구성과 데이터 흐름

```text
공식 HTML·JSON·PDF                         OpenAI Responses API
          |                                           ^
          v                                           |
  외부 스케줄러/CLI ----> 수집·원문 보존 ----> AI 후보 구조화
                                  |                    |
                                  v                    v
                    DSL/legacy 규칙 + audit·simulation·검수
                                  |
                      관리자 승인/rollback
                                  |
                                  v
                         SQLite 게시 카탈로그
                                  |
                        GET /api/catalog + ETag
                                  |
                                  v
+------------------------------- 브라우저 --------------------------------+
| IndexedDB 카탈로그 캐시 + 개인 workspace                     |
|       |                                                                    |
|       +--> Zustand 화면 상태 --> 로컬 조합 계산 --> 결제 기록 |
|       |                                                                    |
|       +--> (선택) Better Auth 세션 --> snapshot/operation 동기화     |
+----------------------------------------------------------------------------+
```

### 3.1 공용 카탈로그 흐름

1. 서버가 게시 상태인 시스템 카드·규칙·브랜드·프로모션·지원 정보로 versioned snapshot을 만든다.
2. `GET /api/catalog`이 ETag와 캐시 가능한 snapshot을 로그인 없이 제공한다.
3. 브라우저는 IndexedDB의 마지막 정상본을 먼저 사용하고, 앱 시작·포커스 복귀·온라인 복귀·사용자 재확인 시 재검증한다.
4. 신규 snapshot 검증 또는 저장이 실패해도 기존 정상 저장본을 유지한다.

### 3.2 추천과 기록 흐름

1. `useAppData`가 공용 카탈로그와 로컬 workspace를 로드해 Zustand에 결합한다.
2. 신규 workspace는 `/setup` 소개에서 시작하고 `/setup/cards`(카드 한 장과 카드 실적 구간으로 고르는 지난달 사용액), `/setup/benefits`(통신사·페이), `/setup/recommendation` 순서로 App Router client navigation을 사용한다. URL로 이동한 단계와 선택한 시스템 카드 ID를 IndexedDB에 동기화하므로 브라우저 뒤로가기·새로고침 뒤에도 같은 지점에서 이어갈 수 있다. 예전 `/setup/performance`, `/setup/favorites` 주소와 저장된 `PERFORMANCE`·`FAVORITES` 단계는 `/setup/benefits`로 이어진다.
3. 완료 전 마지막 경로는 브랜드 선택·금액 입력·결과 공개를 3단계로 안내한다. 브랜드 선택 전에는 `calculateBestCombinations`로 멤버십·구독·페이·카드의 현재 실적·남은 한도·기간·요일·시간·온오프라인 조건을 함께 시뮬레이션한다. 확정 혜택이 있는 브랜드를 모두 앞에 두고(즐겨찾기·사용 이력·인기 순), 확정 혜택을 받을 수 있는 브랜드 수와 예시 결제 금액·혜택 금액을 제안한다. 추천 응답을 확인한 뒤 완료 시각을 저장하며, 조합이 없는 정상 응답도 사용자를 설정 흐름에 가두지 않는다.
4. 홈 화면은 실제 브랜드를 `BRAND`, 미지원 결제처를 `GENERAL`, 공식 상품·경기·장소 등 구매 의도를 `SCENARIO` 결제 대상으로 구분한다. 게시 DSL이 정의한 상황은 선택한 보유 카드에 한해서 검색 결과에 나타난다. 대상 종류와 실제 브랜드 ID 또는 상황 ID만 URL에 보존하며 금액과 일반 결제 표시명은 넣지 않는다. 계정 서버 거래 경로는 아직 브랜드 ID 필수이므로 `SCENARIO` 검색·기록은 로컬 workspace에 한정한다.
5. `src/utils/combination.ts`와 `src/utils/calculation.ts`가 선택한 시스템 카드와 개인 카드를 대상으로 프로모션 계층, 카드 규칙, 한도, 이용 이력과 실적 목표를 비교한다. DSL program이 있는 규칙은 `src/utils/benefit-dsl.ts`의 결정론적 evaluator를 우선 사용하고, 기존 규칙과 커스텀 카드는 기존 계산 경로를 유지하며 legacy compiler로 동등성을 검증한다. 확정 혜택만 기본 순위·확정 결제액에 반영한다. 카드 실적 기여는 혜택 계산 뒤 `src/utils/performance-policy.ts`가 승인금액 전액을 기본값으로 두고 카드별 공식 제외 정책과 확정 할인 step만 별도로 판정한다. 실제 판정 중인 카드 할인 조건이 불확실하면 0원·`UNKNOWN`으로 기록하고 실적 우선 순위를 부풀리지 않는다. 미확인 혜택은 사용자 확인 전 `조건 충족 시`, 승인 경로나 최대치처럼 자동 확정할 수 없는 값은 `정보 제공`으로 분리한다. SKT는 프로필의 등급과 할인형·적립형이 모두 일치할 때만 적용하고, `1천 원당` 혜택은 완성된 1,000원 단위만 계산한다. `GENERAL` 대상은 일반 적용 규칙만, `SCENARIO` 대상은 일반 적용 규칙과 명시적으로 같은 상황 ID의 DSL 규칙만 후보로 삼으며 공용 카탈로그에 가상 브랜드를 추가하지 않는다.
6. 현재 추천은 로컬에서 계산하며, 기존 서버 계정 데이터 경로의 `/api/recommendations`도 같은 도메인 계산기를 공유한다.
7. 사용자가 조건을 모두 확인한 조합만 한 번의 행동으로 기록한다. 로컬 workspace와 계정 API는 결제 기록·확정 혜택 사용량·공통 정책이 계산한 현재 실적 기여액을 각각 하나의 트랜잭션에서 갱신하며, 결제 대상 종류·표시명·조합·카탈로그·실적 판정 snapshot을 보존한다. 0원·불확실 기여는 실적 합계를 올리지 않는다. 프로모션 step에는 필요할 때 안정적인 `promotionUsageGroupId`도 저장해, 이후 유형이나 등급이 바뀌어도 같은 공식 혜택의 공유 한도를 과거 snapshot에서 집계한다. 기록 후 같은 입력의 추천은 새 실적과 남은 한도로 다시 계산하고, 과거 snapshot은 다시 계산하지 않는다. 기존 `brandId`만 있는 기록은 `BRAND` 대상으로 계속 읽는다.

### 3.3 선택적 계정 동기화

1. 로그인은 로컬 workspace를 바꾸지 않으며 사용자가 최초 백업, 빈 기기 복원 또는 명시적 병합을 선택한다.
2. 연결 후 로컬 변경은 device ID, base revision과 UUID operation ID를 가진 IndexedDB outbox에 함께 저장된다.
3. 서버는 계정별 operation ID·request hash로 재전송을 멱등 처리하고, stale revision은 항목별 수정 시각·tombstone 정책으로 병합한다.
4. 브라우저는 revision cursor 이후 변경을 pull하며, 실패한 outbox는 backoff 후 온라인 복귀·화면 복귀·30초 주기·수동 실행에서 재시도한다.

### 3.4 수집·게시 흐름

1. 카드별 출처 registry 또는 DB 출처 설정으로 허용 host·HTML·PDF를 수집한다.
2. 원문, extracted text, response metadata, content hash와 source bundle을 보존한다. SKT adapter는 공식 `totalCount`와 이름순 20건 페이지를 기준으로 전체 목록을 검증한 뒤 각 공식 브랜드 ID의 상세를 동시 요청 4개 이하로 수집하고, 시작 목록을 다시 확인해 수집 중 변동도 감지한다.
3. 카드 혜택은 2026-10-11부터 기본으로 AI API를 호출하지 않는다. 카드 AI 상한이 0이면 원문 의미 hash를 승인 후보의 문서 묶음과 비교만 하고, 바뀐 묶음은 게시 구조화 결과를 새 원문으로 재검증한 `수정안 필요` 후보로 보관한다. 의미 hash는 카드사별 본문 범위만 비교한다(`src/lib/official-document-source.ts`). 반영은 사용자가 연 AI 세션이 `cards:sources`로 원문 차이를 읽고 `cards:revise` 수정안을 만드는 5단계 경로를 따른다. 상한을 1 이상으로 두면 다음 자동 구조화를 쓴다. 카드 혜택 자동 구조화는 AI 인벤토리→BenefitRule 후보와 근거 연결 단계를 거친다. 고정 필드로 충분한 규칙은 `program=null`, 충분하지 않은 계산 규칙은 DSL v1 extension과 0원 legacy fallback을 받는다. 서버는 기존 target·condition·limitConfig를 기본 DSL로 컴파일해 extension과 합성하고, 공식 coverage에서 모든 최종 AST 노드 근거를 재검증한다. 허용 문법 밖 의미는 `unsupportedClauses`로 받는다. 지원되는 일부 adapter는 AI 실패 시 보수적 규칙 추출로 대체한다. SKT는 반대로 규칙 parser를 먼저 적용하고 한 브랜드의 모든 variant가 미해석된 경우에만 해당 공개 목록·상세를 strict schema의 AI 보조 parser에 보낸다. AI 결과는 원문 의미 hash와 DSL·evaluator version을 포함한 key로 재사용하며 원문 인용·variant 완전성 검증에 실패하면 SKT 출처 전체를 `partial`로 낮춘다.
4. schema, DSL 타입·실행량, 근거 인용, 참조 무결성, 숫자·한도, 필드 제거·변경 위험을 audit한다. 금액 영향 `unsupportedClauses`는 `src/lib/benefit-coverage-patterns.ts`의 등록 패턴에 따라 연결 규칙만 조건 확인·0원 정보 제공으로 바꾸거나 카드 주의 문구로 남기고, 미등록 패턴의 규칙은 게시에서 제외한다. 검증·audit·승인은 이 변환을 적용한 게시 형태를 기준으로 하고, 주의 문구와 제외 규칙은 revision snapshot의 `coverage`에 저장해 공개 카드 지원 정보로 전달한다. 관리자는 DSL 요약·근거·고정 입력 simulation, 문구별 반영 단계와 차단 사유를 게시 전에 확인한다.
5. 승인 가능 후보만 사람 관리자가 게시하고, revision snapshot을 활성화한다. 반영 단계·결제처 정정과 원문 변경 반영은 `scripts/revise-card-benefits.ts`가 활성 revision의 승인 후보에 검토된 수정안(`docs/card-benefit-revisions/`)만 적용한 후보를 만들어 같은 검증·audit·승인을 거친다. `수정안 필요` 후보가 있으면 그 새 문서 묶음으로 근거를 검증하고 그 후보를 대체한다. 프로모션도 공식 근거·diff·검수 정책을 거친다. SKT 목록·상세가 하나라도 빠진 bundle은 `partial`로 보존하되 성공 출처 집합에는 넣지 않으며 후보 생성·자동 게시·삭제 관측을 수행하지 않는다.

## 4. 주요 모듈과 책임

| 모듈 | 책임 |
| --- | --- |
| `src/app/` | 홈·설정·히스토리·단계별 `/setup/*`·인증·관리자 화면과 App Router API |
| `src/components/onboarding/` | 첫 소개, URL-진행 상태 동기화, 카드·혜택·실적·즐겨찾기 설정 화면 |
| `src/components/brand/` | 즐겨찾기·최근·주변·카테고리·검색 기반 브랜드 탐색 |
| `src/components/settings/`, `performance/` | 카드·혜택 프로필·실적·소액 기준·싱크·JSON 관리 |
| `src/components/admin/` | 카드 등록, 수집 실행, 후보·diff·근거·오류 검수와 revision 관리 |
| `src/utils/calculation.ts`, `combination.ts` | 규칙별 혜택 계산, 계층별 조합, 한도·사용량·순위 결정 |
| `src/types/benefit-dsl.ts`, `src/utils/benefit-dsl.ts` | DSL v1 타입, 정적 검증, KST 기간 집계, 결정론적 평가와 legacy compiler |
| `src/lib/system-brand-registry.ts`, `GET/POST /api/admin/system-brands` | 새 카드의 공식 결제처를 코드 변경 없이 안정 ID의 공개 registry 데이터로 등록하는 관리자 create-only 경로. 등록 브랜드는 자동 노출(`AUTO`)로 시작한다 |
| `src/lib/card-brand-proposals.ts` | AI 카드 후보가 제안한 새 결제처를 기존 브랜드와 이름·별칭으로 맞추고, 새 매장에는 프로모션과 같은 `official_<hash>` ID를 부여한다. 승인 시 게시 규칙이 참조하는 제안만 자동 노출 브랜드로 등록한다 |
| `src/utils/paymentTarget.ts`, `purchaseScenario.ts` | 실제 브랜드·일반 결제·구매 상황의 snapshot·URL·검색·레거시 기록 호환 계약 |
| `src/utils/performanceGoals.ts` | 카드 규칙·사용자 덮어쓰기에서 실적 추천 목표 파생 |
| `src/utils/benefitBrandSuggestions.ts` | 멤버십·구독·페이·카드 실적·한도와 시점 조건을 금액별로 조합해 첫 추천과 홈 브랜드 순서에 쓰는 확정 혜택 브랜드 선정 |
| `src/utils/firstSetupRoutes.ts` | 저장된 첫 설정 단계와 App Router URL의 고정 매핑 |
| `src/utils/paymentPreferences.ts`, `paymentAppLinks.ts` | workspace 결제수단 설정(기본 결제수단·여는 방식·카드 혜택 확인 기록) 파싱과 계산, 페이 앱 딥링크와 페이 혜택 없는 카드 결제의 선택지. 앱 버튼 숨기기만 브라우저 localStorage에 둔다 |
| `src/lib/benefit-catalog-*` | 공용 snapshot 생성, ETag HTTP 계약, IndexedDB 캐시와 freshness |
| `src/lib/local-workspace*` | 로컬 workspace schema·검증·mutation·IndexedDB 저장·outbox |
| `src/lib/account-workspace-*` | snapshot 백업·복원·병합, operation 동기화와 revision 계약 |
| `src/lib/card-benefit-*` | 카드 원문 수집, AI 구조화, 근거 audit, 후보·revision·batch 상태 |
| `src/lib/promotion-*` | 프로모션 source bundle, parser·AI 분류, 검수·삭제 감지·수집 이력 |
| `src/db/schema/`, `drizzle/` | SQLite 스키마와 검토된 migration |
| `scripts/` | seed, 수집, 카드 전체 검증, 백업·무결성 검증, 추천 benchmark |

## 5. 데이터 모델

### 5.1 공용 도메인과 사용자 도메인

- `categories`, `brands`, `cards`, `benefit_rules`는 `user_id IS NULL`인 시스템 항목과 사용자 소유 커스텀 항목을 모두 표현한다.
- 시스템 카드는 `catalog_status`, `issue_status`, 상품 코드와 공개 caveat로 게시·발급 상태를 구분한다.
- `brands.discovery_visibility`는 `BROWSE`(항상 노출, 기본), `SEARCH_ONLY`(항상 검색 전용), `AUTO`(자동)를 저장한다. 프로모션 자동 발견·관리자 등록·카드 후보 제안으로 새로 생기는 공용 브랜드는 `AUTO`다. 공개 catalog를 만들 때 `src/lib/brand-discovery-visibility.ts`가 게시 카드의 금액 계산 혜택이나 일상 카테고리의 진행 중 프로모션이 있는 `AUTO` 브랜드만 노출로 판정하고, 나머지는 `discoveryVisibility: SEARCH_ONLY`로 싣는다. catalog는 요청마다 다시 계산되므로 프로모션 종료·새 혜택에 따라 노출이 바뀐다. 로그인해도 앱은 기기 저장 데이터와 공개 catalog를 쓴다. 현재 클라이언트가 호출하지 않는 레거시 `/api/app-data`도 `src/lib/brand-discovery-server.ts`로 같은 판정을 적용한다. 탐색 화면은 검색 전용 브랜드를 카테고리·전체·기본 인기 목록에서 빼고 검색·즐겨찾기·이용 기록·개인 혜택 제안으로만 보여준다. migration 0021이 기존 `official_` 브랜드를 `AUTO`로 바꿨다.
- `cards.performance_policy`는 versioned JSON 실적 제외 규칙과 규칙별 공식 URL·인용을 보존한다. 후보에서 정책이 바뀌면 고위험 diff로 검수하고 카드 revision·공개 catalog v3에 함께 보존한다. 정책이 없는 카드·커스텀 카드·구버전 catalog의 새 결제는 승인금액 전액을 예상 실적에 더하며, 과거 기록의 저장된 기여액과 snapshot은 그대로 읽는다.
- 로컬 workspace는 공용 카탈로그와 서로 다른 저장소에 있으며, 선택한 시스템 카드 ID·첫 설정 진행 상태·실적·프로필·기록과 커스텀 항목을 보존한다. 기존 workspace에 명시적 카드 선택이 없으면 과거 실적·기록·개인 카드에서 관리 카드를 추론해 호환하고, 신규 workspace는 명시적 선택만 추천에 사용한다.

### 5.2 카드 혜택 수집

- 출처: `card_benefit_source_configs`
- 원문: `card_benefit_documents`
- 후보·근거: `card_benefit_candidates`, `card_benefit_candidate_documents`
- 게시 이력: `card_benefit_revisions`
- 전체 확인 이력: `card_benefit_collection_runs`
- `benefit_rules.program_version`과 JSON `program`은 승인된 DSL payload를 보존한다. migration `0018_card-benefit-dsl.sql`은 검증된 백업과 격리 리허설 뒤 실제 로컬 DB에도 적용했다. 운영 배포 DB의 schema 변경은 별도 승인과 백업 검증을 요구한다.
- migration `0019_card-performance-policy.sql`은 검증된 백업과 격리 리허설 뒤 로컬 DB에 적용했다. 운영 DB에는 적용하거나 배포하지 않았다.
- migration `0023_merge-duplicate-seed-brands.sql`은 별칭이 없어 `official_` ID로 한 번 더 만들어진 초기 등록 브랜드 5개(알라딘·교보문고·매머드커피·메가박스·엔제리너스)를 원래 브랜드로 합친다. 카드 규칙·프로모션의 브랜드 목록, 사용 그룹, 거래·결제 경로 기록을 옮긴 뒤 복사본을 지운다. 후보·revision의 과거 기록과 `docs/card-benefit-revisions/base`의 SHA 고정 파일은 그대로 둔다. 2026-10-25 검증된 백업과 복사본 리허설 뒤 로컬 DB에 적용했고, 운영 DB에는 해당 브랜드가 없어 적용해도 바뀌는 행이 없다.

### 5.3 프로모션 수집

- 제공자·구독: `promotion_providers`, `subscription_products`
- 게시 혜택: `promotion_offers`. `usage_group_id`는 하나의 공식 혜택에서 파생된 유형·등급 variant가 공유할 일·월·연 한도를 식별한다.
- 원문 bundle: `promotion_source_documents`, `promotion_source_bundles`, 연결 테이블
- 앱 관측: 카카오페이 굿딜은 서버가 수집하지 않는다. 폰 관측 앱이 올린 기록을 `kakaopay-gooddeal` 출처의 원문 document로 저장하고, metadata의 `appObservation.gate`에 관문 결과를 남긴다. 통과한 기록만 브랜드별 할인 혜택 후보(`CONFIRMED` 계산, 최대 할인 `할인율 × 50만원`, 한도 안내 문구)를 만들고 자동 게시하며, 다음 날 업로드를 두 번째 관측으로 삼아 기존 삭제 감지를 그대로 쓴다. 변하지 않은 혜택도 업로드마다 `collectedAt`을 관측 시각으로 바꾸고, 추천 엔진은 7일보다 오래된 굿딜 혜택을 뺀다. 정기 수집은 이 출처를 건너뛴다.
- 굿딜 브랜드 ID: `gooddeal_brand_links`(브랜드당 하나, 굿딜 ID unique)는 카카오페이 공유 링크에서 얻은 `brd-…` ID만 담는다. Mac의 `npm run gooddeal:link`로 로컬에 넣고 `catalog:sync -- gooddeal-links`(sync 토큰, 추가·변경만, 없는 브랜드는 건너뜀)로 운영에 보낸다. 공개 catalog는 이를 `Brand.goodDealId`로 싣고, 굿딜 결제 버튼은 이 ID로 브랜드 굿딜 결제 화면을 연다(TASK-32).
- 후보·실행: `promotion_candidates`, `promotion_collection_runs`
- 구조화 안전장치: 출처별 parser가 반복 확인된 표시 금액, 항목별 U+ 혜택, 상품·카테고리·고객 범위와 복합 정보용 혜택을 구조화한다. SKT parser는 할인형·적립형을 별도 action으로 만들고 상세의 횟수·혜택 금액 상한·최소 결제·상품 범위·채널·카드 형태 조건을 필드별 근거와 연결한다. 쿠폰 다운로드 앱을 구매 채널로 간주하지 않으며, 목록·상세에 같은 문장이 있어도 요구된 브랜드 상세 문서 안에서 근거 존재를 별도로 확인한다. 규칙 미해석 브랜드의 AI 보조 결과는 원문 hash, provider·model, variant와 field evidence를 후보 diff에 보존한다. 복수 혜택·요율이나 상품·대상 계산을 단일 금액으로 확정할 수 없으면 정보 제공 또는 조건부로 낮추며, 모든 신규·변경 SKT 후보는 사람 검수 전 게시하지 않는다. 공식 API 필드와 표시 문구의 충돌이 단일 원문 안에서 해소되지 않으면 `autoPublish`를 차단하고 후보로 남긴다.
- 자동 삭제: `promotion_candidates.diff.removalObservation`에 완전 수집별 출처 bundle과 시각을 누적한다. 첫 누락 5분 뒤 자동 재수집에서도 사라진 경우만 `REMOVAL_AUTO_CONFIRMED`로 승인하고, 자동 처리 주체·정책·관측 목록을 같은 diff에 보존한다. CLI는 두 번째 수집까지 프로세스를 유지하고, 관리자 수동 수집은 단일 앱 프로세스의 중복 방지 타이머로 재확인한다. 재시작으로 타이머가 사라져도 후보가 DB에 남아 다음 완전 수집에서 다시 판정된다.

### 5.4 계정·거래

- Better Auth: `user`, `session`, `account`, `verification`
- 선택적 싱크: `account_workspace_snapshots`, `account_workspace_operations`
- 기존 서버 계정 경로: `user_benefit_profiles`, `user_card_performances`, `transaction_history`, `transaction_benefits`
- 승인 가맹점 근거: `merchant_route_verifications`

## 6. API 및 외부 연동 계약

### 6.1 공개 API

- `GET /api/catalog`: 로그인 없는 공용 snapshot. schema v3에 게시 DSL program을 포함하고, parser는 브라우저에 남은 v2도 계속 읽는다. `ETag`/`If-None-Match`로 304를 지원하고 개인·내부 검수 데이터를 제외한다. 수집 시각은 앱 관측 혜택(굿딜)에만 `collectedAt`으로 싣는다. 추천 엔진이 관측 날짜를 보여 주고 7일 지난 값을 빼는 데 쓴다.
- `GET /api/health`: SQLite 연결을 확인하고 `ok` 또는 503 `unavailable`을 `no-store`로 반환한다.
- `POST /api/app-observations/kakaopay-gooddeal`: 굿딜 관측 앱 업로드. 세션 대신 `KAKAOPAY_GOODDEAL_UPLOAD_TOKEN` Bearer 토큰만 받고, 토큰이 없으면 503으로 닫힌다. 기록은 원문 document로 보존하고 검증 관문을 통과하면 할인 혜택으로 자동 게시하며, 통과하지 못하면 422와 사유를 돌려준다(`src/lib/gooddeal-observation.ts`, `ingestGoodDealObservation`).

### 6.2 인증 API

- `/api/auth/*`: Better Auth 세션·이메일/비밀번호. `ALLOW_SIGN_UP=true`인 기간에만 가입한다.
- `/api/account/data`: 사용자별 snapshot 생성·조회·갱신·명시적 병합·삭제. 5 MiB 입력 상한과 expected revision을 검증한다.
- `/api/account/sync`: 멱등 operation push와 revision cursor pull. 사용자 세션에서 소유권을 결정한다.
- `/api/cards`, `/api/brands`, `/api/categories`, `/api/rules`, `/api/performances`, `/api/transactions`, `/api/recommendations`, `/api/app-data`: 기존 서버 계정 데이터 경로. local-first 전환 안전성이 유지되는 동안 보존한다.

### 6.3 관리자 API

- `/api/admin/system-cards`: 시스템 카드와 공식 출처 등록·상태 관리
- `/api/admin/card-benefits`: 카드 수집, 후보 승인·반려, revision rollback과 실행 이력
- `/api/admin/promotions`: 프로모션 수집, 후보 검수·수정·승인·반려·삭제 감지 처리

모든 관리자 API는 `requireAdmin`으로 세션과 관리자 권한을 검증한다. mutation은 설정된 서비스 origin과 `Origin`, `Sec-Fetch-Site`를 비교한다.

### 6.4 외부 계약

- 공식 원문 수집은 출처별 허용 host, 크기·timeout·content type 제한과 원문 hash를 적용한다.
- OpenAI에는 공개 원문만 보내며 Responses API structured output을 schema로 재검증한다. API key·model·최대 문자수·배치 호출 상한은 서버 환경 설정으로 관리한다.
- Discord webhook은 예정 연동이며 현재 실행 계약은 없다.

## 7. 인증과 권한

- `/`, `/settings`, `/history`는 공개 화면이며 개인 데이터는 로컬에 저장한다.
- `/admin/*`와 `/design-lab`은 `src/proxy.ts`에서 세션을 요구한다. 페이지 보호에 더해 mutation API에서 다시 권한을 검증한다.
- `ADMIN_EMAILS`가 설정되면 해당 목록이 관리자 기준이다.
- 단일 소유자 배포의 `ADMIN_ACCESS_MODE=FIRST_USER`는 `ADMIN_EMAILS`가 비어 있고 가입이 닫힌 경우에만 최초 계정을 관리자로 인정한다.
- 공개 배포의 가입은 평소 `ALLOW_SIGN_UP=false`를 유지한다.

## 8. 오류 처리와 관측성

### 현재

- API는 입력·인증·권한·충돌·서버 오류를 HTTP 상태와 사용자용 메시지로 구분한다.
- 로컬 workspace·카탈로그 실패는 toast와 freshness 상태로 안내하고 사용 가능한 마지막 정상본을 유지한다.
- 카드·프로모션 수집 실행은 DB에 상태, 항목별 성공·실패·미룸, AI·cache 사용과 검증 오류를 남긴다.
- 카드 전체 확인 CLI는 일부 실패·미룸·검증 오류가 있으면 운영 경고용 exit code 2를 반환한다. 카드 AI가 꺼진 기본 운영에서는 원문 변경으로 생긴 `수정안 필요` 후보도 검증 오류로 세어 같은 종료 코드로 알리고, 관리자 화면은 별도 배너로 보여 준다.

### 예정

- 외부 스케줄러가 연속 실패, 카탈로그 갱신 지연과 health 이상을 Discord webhook으로 알린다. URL·메시지 범위는 연동 직전 승인받는다.
- 비공개 베타에는 행동 분석 SDK나 별도 사용자 테레메트리를 추가하지 않는다.

## 9. 테스트 전략

- 도메인 단위 테스트: 혜택 계산, 조합 순위, 실적, 한도, 승인 경로, source audit, diff·삭제 감지
- 계약·통합 테스트: 공용 카탈로그, ETag·freshness, local workspace, snapshot·operation 동기화, 관리자 API, 공식 fixture parser
- 회귀 테스트: 대표 결제 fixture와 snapshot, 실적 경계, 한도 직전·교차·소진 후
- 정적·빌드: `npm run lint`, `npm test`, `npm run build`
- 성능: `npm run benchmark:recommendations`로 실제 카탈로그의 로컬 조합 계산을 반복 측정
- 브라우저: 핵심 흐름을 데스크톱·모바일 viewport에서 확인하고 콘솔 오류, 빈 상태, 포커스, 터치 타겟과 텍스트 잘림을 검사
- 실기기: 온보딩과 10초 추천 흐름을 베타 참여자의 브라우저에서 수동 계측. 현재 미완료이며 `TASK-05`에서 검증한다.

## 10. 로컬 개발 환경

```bash
npm ci
cp .env.example .env
npm run dev
```

`npm run dev`는 migration과 멱등 seed 후 Next.js webpack 개발 서버를 기본 `http://localhost:3000`에 시작한다. `DATABASE_PATH`의 상대 경로는 명령을 실행한 현재 디렉터리 기준이다.

필수·선택 환경 변수와 로컬 가입 여부는 `.env.example`과 `README.md`를 따른다. 비밀값은 저장소에 커밋하지 않는다.

스키마 변경 순서는 다음과 같다.

```bash
npm run db:generate -- --name=<change-name>
npm run db:migrate
npm run db:seed
```

`src/db/schema/`와 검토·커밋된 `drizzle/` migration이 SQLite 기준이다. 루트의 Supabase SQL은 레거시 참고이며 SQLite에 실행하지 않는다.

## 11. 배포와 롤백

- 기본 개발 브랜치는 `main` 하나이며 `promotion` 브랜치는 2026-10-09 main에 병합한 뒤 제거했다. 배포 계약의 목표 앱 ID는 `cherrypicker`다. 기존 `cherrypicker-promotion` 운영 앱에서의 전환은 `docs/cherrypicker-domain-transition.md`로 관리하며, 계약 변경만으로 기존 앱의 도메인·DB가 이동했다고 간주하지 않는다.
- `cherrypicker-demo` 앱은 `contest-demo` 브랜치의 공모전 버전(`b2ec3ec` 기반, 첫 방문 데모 프로필 포함)을 시연용으로 유지하는 별도 배포다. main의 배포 계약과 독립적이며 main에 병합하지 않는다.
- Docker entrypoint의 인증 origin은 명시적인 `BETTER_AUTH_URL`, 플랫폼의 `APP_BASE_URL`, `https://cherrypicker.app.hurdoo.kr` 순서로 결정한다. 기존·신규 호스트에서 동일한 이미지의 인증과 mutation origin 검사가 각각의 주소를 따른다.
- `deploy.json`은 2026-09-28 승인에 따라 첫 계정 생성 없이 public 접근과 `ALLOW_SIGN_UP=false`, `/api/health`, `/data` 영속 볼륨, 필수 `BETTER_AUTH_SECRET`과 선택 `OPENAI_API_KEY`·`KAKAOPAY_GOODDEAL_UPLOAD_TOKEN`의 names-only 계약을 선언한다. 설정 전용 handoff를 대시보드에서 적용하며 계정 없는 동안 관리자·계정 동기화는 사용하지 않는다. 새 앱은 2026-09-16 승인에 따라 빈 DB에 커밋된 migration·seed를 적용하며 기존 DB를 이전하지 않는다.
- Docker entrypoint는 기존 DB가 있으면 시작 전 snapshot을 만들고 migration·seed를 적용한 뒤 단일 Next.js 프로세스를 실행한다.
- 이미지 롤백은 `/data` SQLite 상태를 되돌리지 않는다. schema 변경 전에는 일관된 백업과 복구 가능성을 확인한다.
- 비공개 베타 전에 새 상시 외부 백업 계층은 추가하지 않지만, 이미 구현된 온라인 backup·verify·restore 런북을 1회 검증한다.
- 관리형 deployd는 저장소의 `deploy/systemd/` timer를 자동 설치하지 않는다. 카드 주 1회·프로모션 매일 실행은 별도 외부 스케줄러에서 확인해야 한다.

실제 배포·rollback·secret 변경은 사용자의 명시적 요청과 해당 배포 절차를 따른다.

## 12. 알려진 위험과 대안

| 위험 | 현재 대응 | 남은 작업·대안 |
| --- | --- | --- |
| 공식 문서 표현의 모호함과 AI 누락 | 원문·bundle 보존, 근거 audit, 검수 차단, revision | 베타 카드별 대표 거래 golden test를 완성한다. |
| 혜택 과대 계산 | 확정·조건부·정보 구분, 한도·사용량 회귀 테스트 | 실사용 결제 상황의 경계 케이스를 추가한다. |
| 브라우저 삭제·origin 변경으로 개인 데이터 유실 | JSON export·import, 선택적 계정 동기화 | 온보딩·설정에서 일반 용어로 안내한다. |
| SQLite 다중 writer·디스크 장애 | 단일 앱 프로세스, WAL 포함 online backup | 오픈 베타 전 외부 복제·보존 정책을 결정한다. |
| 수집 실패나 삭제 오탐 | 미승인 후보가 게시본을 변경하지 않음, 삭제 의심 검수 | 주기 실행·연속 실패 알림을 배포 환경에 연결한다. |
| AI 비용 소진 | 의미 hash cache, 배치 상한, 무비용 변경 감지 | 남은 credit 초과 지출은 명시적 승인받는다. |
| 비공개 베타 지표 부족 | 소유자의 직접 피드백 | 베타 후 필요성이 확인되면 opt-in 지표를 별도 승인한다. |
| 관리자 `FIRST_USER` 오설정 | 가입이 닫힌 단일 소유자 배포에서만 활성 | 공개 확대 전 `ADMIN_EMAILS` 등 명시적 권한 구성을 재검토한다. |

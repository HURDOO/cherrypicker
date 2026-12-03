# 굿딜 브랜드 링크 등록

굿딜 추천의 카카오페이 버튼은 브랜드 굿딜 ID(`brd-…`)가 등록된 브랜드만 그 브랜드의 굿딜 결제 화면을 바로 연다. 등록되지 않은 브랜드는 굿딜 홈을 연다. 배경과 관측 기록은 [굿딜 문서 · 브랜드 직접 열기](./kakaopay-gooddeal-observation.md#브랜드-직접-열기2026-12-02), 작업 기록은 `docs/TASKS.md`의 TASK-32에 있다.

## 등록된 브랜드

2026-12-04 기준으로 로컬 DB와 운영에 같은 14개가 있다. 브랜드를 더 등록하면 이 표도 갱신한다. 실제 목록은 `npm run gooddeal:link -- list`로 확인한다.

| 브랜드 | 체리피커 브랜드 ID | 굿딜 ID |
|---|---|---|
| 세븐일레븐 | `seveneleven` | `brd-6a62c889-d0cc4e-54edb880c2` |
| CU | `cu` | `brd-689ad0f7-5b63f6-5a5890e6d5` |
| GS25 | `gs25` | `brd-32b6bcde-9364-43a7-8bce-18fe553a3d32` |
| 이마트24 | `emart24` | `brd-17a88585-1b53-4d03-b333-e0a3c52fd413` |
| 메가MGC커피 | `mega` | `brd-f9cfb55b-a98c-438c-a17b-32dd98446e3e` |
| 컴포즈커피 | `compose` | `brd-c6009a95-dd9c-48ea-a8ce-15d8414ced39` |
| 매머드커피 | `mammoth` | `brd-0f5520c7-d03d-44bd-a151-6bc5d508d6bb` |
| 스타벅스 | `starbucks` | `brd-6af2a8bc-33c3a6-74d9487deb` |
| 투썸플레이스 | `twosome` | `brd-5a8ff286-2a94-4b19-b7c9-a082b8d05c03` |
| 공차 | `gongcha` | `brd-67ee6712-da01c9-04dbb0d477` |
| 파리바게뜨 | `paris_baguette` | `brd-59640feb-f46a-49b3-a425-bf6f910d6661` |
| 올리브영 | `oliveyoung` | `brd-6abb5cb4-840b74-48dd881995` |
| 맘스터치 | `momstouch` | `brd-67ca822b-971236-4e76744bb6` |
| 쉐이크쉑 | `official_a784162bdd01f6d7` | `brd-687dec2f-7dd469-79911bd2cd` |

`CU 행사상품`(`cu_event`)과 `CU Npay 카드`처럼 이름이 비슷한 다른 브랜드에는 넣지 않았다.

## 등록하는 법

1. 폰의 카카오페이 굿딜에서 브랜드 상세를 열고 공유 버튼으로 링크를 복사한다. `https://link.kakaopay.com/_/XXXXXXX` 형식이다. 뒤에 붙은 리워드 쿼리는 그대로 둬도 된다(등록 도구가 뗀다).
2. Mac에서 로컬 DB에 등록한다. `--brand`에는 체리피커 브랜드 ID나 정확한 브랜드 이름을 쓴다.

   ```sh
   npm run gooddeal:link -- https://link.kakaopay.com/_/XXXXXXX --brand=<브랜드 ID 또는 이름>
   npm run gooddeal:link -- list
   ```

   브랜드 ID는 `sqlite3 data/cherrypicker.db "select id, name from brands where user_id is null and name like '%이름%'"`으로 찾는다.
3. 운영에 반영한다. dry-run 결과의 `added`·`updated`·`missingBrands`를 확인한 다음 실제로 보낸다. `CATALOG_SYNC_TOKEN`은 `.env.local`에서 읽는다.

   ```sh
   npm run catalog:sync -- gooddeal-links --target=https://cherrypicker.app.hurdoo.kr --dry-run
   npm run catalog:sync -- gooddeal-links --target=https://cherrypicker.app.hurdoo.kr
   ```

4. 운영 반영은 배포가 아니라서 바로 적용된다. 폰에서 체리피커를 새로고침하고 그 브랜드의 굿딜 버튼을 눌러 결제 화면이 뜨는지 확인한다. 이 표에도 한 줄 추가한다.

## 규칙

- **ID는 공유 링크에서만 얻는다.** 목업, 다른 환경 값, 추측한 ID나 경로는 쓰지 않는다. 2026-12-02에 sandbox 목업 ID로 만든 `kakaopay://payweb?url=…/brand/<id>` 링크가 카카오페이 로그아웃을 일으켰다.
- **새 링크는 사용자가 폰에서 직접 누른다.** adb로 카카오페이 딥링크를 열지 않는다. 시험해 보지 않은 `kakaopay://` 링크를 열 때는 로그아웃될 수 있다고 먼저 알린다.
- **등록 도구가 하는 일**: 쿼리와 fragment(리워드 ID)를 떼고, `link.kakaopay.com` 안의 이동만 최대 3번 따라간다. `https://link.kakaopay.com/u/payweb?url=https://good-deal-web.kakaopay.com/payment/<brd-id>…`에 도착해야 ID를 뽑는다. 카카오페이 앱이나 계정은 건드리지 않는다.
- **저장 규칙**: 테이블은 `gooddeal_brand_links`이고 브랜드당 ID는 하나다. 시스템 브랜드에만 넣을 수 있다. 같은 굿딜 ID를 두 브랜드에 넣을 수 없다. ID 형식은 `brd-` 뒤에 16진수 묶음이 3~5개인 형태다(`brd-6a62c889-d0cc4e-54edb880c2`, `brd-<uuid>`).
- **운영 동기화**: 추가·변경만 하고, 번들에 없는 ID는 지우지 않는다. 운영에 없는 브랜드는 건너뛰고 `missingBrands`로 알려 준다. 운영에서 ID를 지워야 하면 별도 작업으로 다룬다.
- **버튼이 여는 주소**: 공유 페이지는 OS와 상관없이 `kakaotalk://kakaopay/payweb?url=…&bg_color=bg_grey&navigation=hide`로 넘긴다. 따라서 결제 화면은 카카오톡 안의 카카오페이에서 열린다. 폰에서는 이 주소를 바로 연다. 안드로이드는 `com.kakao.talk` intent로 감싸고, 카카오톡이 없으면 https 공유 링크로 넘어간다. 그 밖의 환경은 https 공유 링크를 연다. 코드는 `src/utils/paymentAppLinks.ts`의 `goodDealAction`이다.

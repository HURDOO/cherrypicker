# 결제·멤버십 앱 딥링크 조사 보고서

- 조사일: 2026-10-28
- 기기: Galaxy Z Fold7 (SM-F966N), Android 17, 사용자 0
- 방법: `dumpsys package`의 intent filter 추출(폰 안에서 필터링) → base APK에서 `scheme://` 문자열 검색(디컴파일 없음) → 승인받은 주소만 `am start`로 하나씩 실행 → ResumedActivity 확인, 화면은 사용자가 직접 확인
- 개인정보: 화면 캡처·덤프 안 함, 입력 안 함, 카드사·잔액 등 기록 안 함. query 값은 APK에 고정된 상수만 표기하고, 토큰일 수 있는 값은 `***`로 가림
- 임시 파일: 폰 `/data/local/tmp` 스크립트와 PC에 받은 APK 모두 삭제함

---

## 1. 카카오페이 (카카오톡 경유 + 카카오페이 앱)

### 패키지
| 앱 | 패키지 | versionName |
|---|---|---|
| 카카오톡 | `com.kakao.talk` | 26.9.1 |
| 카카오페이 | `com.kakaopay.app` | 26.9.0 |

### 등록된 scheme / host / path (BROWSABLE만, 결제 관련)
- 카카오페이 앱 `com.kakaopay.app/.scheme.PayCustomSchemeActivity`
  - `kakaopay://` (host 제한 없음)
  - `https://link.kakaopay.com` path prefix `/_/`, `/p`, `/u`
  - `https://pay-home.kakao.com` path prefix `/pay/scheme`
  - Airbridge 도메인 `kakaopay.abr.ge`, `kakaopay.airbridge.io` 등
- 카카오톡 `com.kakao.talk/.kakaopay.PayEntryActivity`
  - `kakaotalk://kakaopay` (모든 path)
  - `https://pay-home.kakao.com`, `https://link.kakaopay.com` path prefix `/talk/scheme`, `/t`
  - 참고: `kakaotalk://kakaopay/offline/dqr`는 BROWSABLE이 아님 → 웹에서 못 엶

### 시험 결과
| # | 주소 | ResumedActivity | 사용자가 본 화면 | 인증 |
|---|---|---|---|---|
| 1 | `kakaotalk://kakaopay/home` | `com.kakao.talk/.kakaopay.home.ui.PayHomeActivity` | 카카오페이 홈 | 없음 |
| 2 | `kakaotalk://kakaopay/offline` | `com.kakao.talk/.kakaopay.home.ui.PayHomeActivity` | 페이머니 현장결제 바코드 | 없음 |
| 3 | `kakaotalk://kakaopay/payment/offline` | `com.kakao.talk/.kakaopay.home.ui.PayHomeActivity` | 페이머니 현장결제 바코드 | 없음 |
| 4 | `kakaotalk://kakaopay/payment/internal/domestic/barcode` | `com.kakao.talk/com.kakaopay.android.payment.bridge.PayPaymentBridgeBottomSheetActivity` | 페이머니 현장결제 바코드 | 없음 |
| A6 | `kakaotalk://kakaopay/offline?screen=spay` | `com.kakao.talk/.kakaopay.home.ui.PayHomeActivity` | 페이머니로 삼성페이 활성화 | 없음 |
| A7 | `kakaotalk://kakaopay/membership` | `com.kakao.talk/.kakaopay.KakaoPayActivity` | "잘못된 링크" 팝업 | - |
| 5 | `kakaopay://home` | `com.kakaopay.app/.main.PayMainActivity` | 카카오페이 홈 | 없음 |
| 6 | `kakaopay://payment/offline` | `com.kakaopay.app/.main.PayMainActivity` | 등록 카드 현장결제 바코드 | 없음 |
| 7 | `kakaopay://payment/spay` | `com.kakaopay.app/.main.PayMainActivity` | 등록 카드로 삼성페이 활성화 (바코드 아님) | 없음 |
| A8 | `kakaopay://payment/offline?base=payment&method_type=card` | `com.kakaopay.app/.main.PayMainActivity` | 결제 탭 홈 (결제수단 활성화 안 됨) | 없음 |
| A9 | `kakaopay://payment/offline?base=payment&method_type=membership` | `com.kakaopay.app/.main.PayMainActivity` | 멤버십 바코드 화면으로 이동. 등록된 멤버십이 없어 등록 화면 표시 | 없음 |

### 바코드 직행 / 카드 지정
- **바코드 직행: 가능**
  - 카카오톡 경유(2–4번): 기본 결제수단이 **페이머니**
  - 카카오페이 앱(6번): 기본 결제수단이 **등록 카드**
- **삼성페이 직행: 가능**
  - `kakaopay://payment/spay` → 등록 카드
  - `kakaotalk://kakaopay/offline?screen=spay` → 페이머니
- **멤버십 직행: 가능할 것으로 보임** (A9. 등록된 멤버십이 없어 바코드 표시는 확인 못 함)
- **카드 지정: 파라미터는 있지만 웹앱에서 쓸 수 없음**
  - APK 안에 `kakaopay://payment/offline?base=payment&method_type=card&kard_key=***` 문자열이 있음
  - `kard_key`는 사용자별 카드 식별값으로 보이며, 앱 밖에서 이 값을 얻는 방법은 찾지 못함
  - 규칙에 따라 값을 추측해서 시험하지 않음
  - `kard_key` 없이 `method_type=card`만 주면 바코드가 아니라 결제 탭 홈이 열림(A8) → 쓰지 말 것
  - intent extra로 카드를 고르는 키는 확인하지 못함 (디컴파일 없이는 확인 불가)

- 적용(2026-12-04): 카드로 결제하는 카카오페이 버튼은 안드로이드에서 카카오페이 앱(`kakaopay://payment/offline`, 삼성페이는 `payment/spay`)을 먼저 연다. 앱이 처음부터 등록한 카드로 열리기 때문이다. 앱이 없으면 intent 대비 주소인 `https://link.kakaopay.com/u/offline`(삼성페이는 `/u/offline?screen=spay`)로 넘어간다. 카카오페이 연결 페이지(link-web 빌드 `4fe6256`)는 `/u/<경로>`를 `kakaotalk://kakaopay/<경로>`로 넘기므로, 카카오톡으로만 페이를 쓰는 사람은 카카오톡 페이머니 화면이 열린다. 이 대비 경로는 코드를 읽어 확인했을 뿐 카카오페이 앱이 없는 기기에서는 아직 시험하지 않았다. iOS는 대비 주소를 붙일 수 없어 카드도 카카오톡 링크를 그대로 연다. 페이머니 결제도 카카오톡 링크를 쓴다. 등록 카드가 여러 장일 때 어떤 카드로 열리는지(주 카드인지, 최근에 쓴 카드인지)는 아직 확인하지 않았다.

### 권장 intent:// 문자열
```
# 카드 바코드 (카카오페이 앱)
intent://payment/offline#Intent;scheme=kakaopay;package=com.kakaopay.app;S.browser_fallback_url=https%3A%2F%2Fplay.google.com%2Fstore%2Fapps%2Fdetails%3Fid%3Dcom.kakaopay.app;end

# 카드 삼성페이 (카카오페이 앱)
intent://payment/spay#Intent;scheme=kakaopay;package=com.kakaopay.app;S.browser_fallback_url=https%3A%2F%2Fplay.google.com%2Fstore%2Fapps%2Fdetails%3Fid%3Dcom.kakaopay.app;end

# 멤버십 바코드 (카카오페이 앱)
intent://payment/offline?base=payment&method_type=membership#Intent;scheme=kakaopay;package=com.kakaopay.app;S.browser_fallback_url=https%3A%2F%2Fplay.google.com%2Fstore%2Fapps%2Fdetails%3Fid%3Dcom.kakaopay.app;end

# 카카오페이 앱 홈
intent://home#Intent;scheme=kakaopay;package=com.kakaopay.app;S.browser_fallback_url=https%3A%2F%2Fplay.google.com%2Fstore%2Fapps%2Fdetails%3Fid%3Dcom.kakaopay.app;end

# 페이머니 바코드 (카카오톡 경유)
intent://kakaopay/offline#Intent;scheme=kakaotalk;package=com.kakao.talk;S.browser_fallback_url=https%3A%2F%2Fplay.google.com%2Fstore%2Fapps%2Fdetails%3Fid%3Dcom.kakao.talk;end

# 페이머니 삼성페이 (카카오톡 경유)
intent://kakaopay/offline?screen=spay#Intent;scheme=kakaotalk;package=com.kakao.talk;S.browser_fallback_url=https%3A%2F%2Fplay.google.com%2Fstore%2Fapps%2Fdetails%3Fid%3Dcom.kakao.talk;end

# 카카오페이 홈 (카카오톡 경유)
intent://kakaopay/home#Intent;scheme=kakaotalk;package=com.kakao.talk;S.browser_fallback_url=https%3A%2F%2Fplay.google.com%2Fstore%2Fapps%2Fdetails%3Fid%3Dcom.kakao.talk;end
```

### 불확실한 점
- 2번과 3번은 activity가 1번과 같음(`PayHomeActivity`). 같은 activity 안에서 화면만 바뀌는 구조로 보임
- A7(`membership`)이 실패한 이유는 확인 못 함. APK의 원래 문자열에 붙어 있던 추적 파라미터(`t_src`/`t_ch`/`t_obj`)가 필요한 것일 수 있지만, 값을 추측하지 않아 시험하지 않음
- 기본 결제수단(페이머니 / 등록 카드)은 계정 설정에 따라 달라질 수 있음
- https 앱링크(`link.kakaopay.com/...`, `pay-home.kakao.com/pay/scheme...`)는 path와 파라미터 형식을 몰라 시험하지 않음

---

## 2. 네이버페이

### 패키지
| 앱 | 패키지 | versionName |
|---|---|---|
| 네이버페이 | `com.naverfin.payapp` | 3.10.0 (Play 스토어에 업데이트 없음) |
| 네이버 | `com.nhn.android.search` | 12.24.5 (참고만, 시험 안 함) |

### 등록된 scheme / host / path (BROWSABLE, `com.naverfin.payapp/.SchemeActivity`)
- `naverpayapp://` host: `showservicemenu`, `inappbrowser`, `qrpay`, `mydataauth`, `payments`
- `https://applink.pay.naver.com`, `https://npay.onelink.me`
- (test-app / beta2-app 도메인은 내부 테스트용)

### APK의 `showservicemenu` 고정 상수
- `menuName`: `payment`, `remit`, `order`, `transport`, `notiList`, `appSettings`
- `menuName=payment`일 때 `subMenuName`: `pay`, `qr`, `mst`, `membership`, `coupon`, `nearbyMerchant`
- `action`: `activateSpay`, `updateSpay`, `showAddingCard`, `showManagingCard`, `showPaymentDetail`, `showPointDetails`
- `payType`: `npay`, `defaultPay`
- `modelId=***`: 사용자별 값으로 보임

### 시험 결과
| # | 주소 | ResumedActivity | 사용자가 본 화면 | 인증 |
|---|---|---|---|---|
| 8 | `naverpayapp://` | `com.naverfin.payapp/.MainActivity` | 앱 열림 + **"앱 업데이트 필요" 팝업** (재시도해도 뜸). 최근 사용 카드로 삼성페이 활성화 | 없음 |
| A1 | `naverpayapp://showservicemenu?menuName=payment&subMenuName=pay` | `com.naverfin.payapp/.MainActivity` | 팝업 없음, 마지막 사용 카드로 삼성페이 활성화 | 없음 |
| A2 | `naverpayapp://showservicemenu?menuName=payment&subMenuName=qr` | `com.naverfin.payapp/.MainActivity` | 마지막 사용 카드의 현장결제 QR | 없음 |
| A3 | `naverpayapp://showservicemenu?menuName=payment&subMenuName=mst` | `com.naverfin.payapp/.MainActivity` | 마지막 사용 카드로 삼성페이 활성화. 재시험에서 **실제 활성화 확인 (활성화 햅틱 옴)** | 없음 |
| A4 | `...subMenuName=mst&action=activateSpay` | `com.naverfin.payapp/.MainActivity` | A3과 같음 | 없음 |
| A5 | `naverpayapp://showservicemenu?menuName=payment&subMenuName=membership` | `com.naverfin.payapp/.MainActivity` | 네이버페이에 등록한 멤버십 화면 | 없음 |

### 바코드 직행 / 카드 지정
- **QR 직행: 가능** (A2). 네이버페이 현장결제는 바코드가 아니라 QR 화면이 열림
- **삼성페이 직행: 가능** (A3. 실제 활성화 확인)
- **멤버십 직행: 가능** (A5)
- **카드 지정: 웹앱에서는 불가**
  - `payType`(`npay` / `defaultPay`)은 결제 방식 구분 값으로 보이며, 특정 카드를 고르는 값은 아님
  - APK 문자열에 `modelId=***`가 있지만 사용자별 값으로 보여 얻을 방법이 없음. 시험하지 않음
  - 결제수단은 앱에 마지막으로 쓴 카드가 자동으로 선택됨

### 권장 intent:// 문자열
```
# 현장결제 QR
intent://showservicemenu?menuName=payment&subMenuName=qr#Intent;scheme=naverpayapp;package=com.naverfin.payapp;S.browser_fallback_url=https%3A%2F%2Fplay.google.com%2Fstore%2Fapps%2Fdetails%3Fid%3Dcom.naverfin.payapp;end

# 삼성페이
intent://showservicemenu?menuName=payment&subMenuName=mst#Intent;scheme=naverpayapp;package=com.naverfin.payapp;S.browser_fallback_url=https%3A%2F%2Fplay.google.com%2Fstore%2Fapps%2Fdetails%3Fid%3Dcom.naverfin.payapp;end

# 멤버십
intent://showservicemenu?menuName=payment&subMenuName=membership#Intent;scheme=naverpayapp;package=com.naverfin.payapp;S.browser_fallback_url=https%3A%2F%2Fplay.google.com%2Fstore%2Fapps%2Fdetails%3Fid%3Dcom.naverfin.payapp;end
```
- `naverpayapp://`(host 없음)은 업데이트 팝업이 떠서 **권장하지 않음**
- HTML `href`에 넣을 때는 `&`를 `&amp;`로 써도 됨 (브라우저가 해석함)

### 불확실한 점
- 8번의 업데이트 팝업은 host가 없는 주소를 앱이 "모르는 기능"으로 처리해서 뜨는 것으로 추정함 (확인 안 됨)
- A1(`pay`)은 이 계정에서는 삼성페이 화면이 열렸음. 이게 `pay`의 고정 동작인지, 마지막으로 쓴 결제 방식을 따라가는 것인지는 구분하지 못함
- "앱 홈만 여는" 주소는 시험하지 않음 (`menuName=remit`, `order` 등은 미시험)
- 네이버 앱(`naversearchapp://payments`, `mininpay`)은 APK에 완성된 주소 문자열이 없어 시험하지 않음

---

## 3. T멤버십

### 패키지
| 앱 | 패키지 | versionName |
|---|---|---|
| T멤버십 | `com.tms` | 20.6.3 (사용자가 앱을 연 뒤 ResumedActivity로 확인) |

### 등록된 scheme / host / path (BROWSABLE)
- `com.tms/.activity.MPOnePassActivity`: scheme `mponepass`, `pocOnePass`, `poconepass` / host 없음 또는 `goOnePassMenu`
- `com.tms/.activity.MPOneLinkActivity`: `https://sktmembership.onelink.me` path prefix `/T18s`
- APK 문자열: `mponepass://native/{barcode, subscriptionbarcode, main, login, joinmembership, myarea, movemaintab?tabIndex=***, ...}`, `mponepass://openurl?url=***`

### 시험 결과
| # | 주소 | LaunchState | ResumedActivity | 사용자가 본 화면 | 인증 |
|---|---|---|---|---|---|
| 9 (1차) | `mponepass://` | - | `com.tms/.activity.home.MPHomeActivity` | 결제 바코드. 단, 앱에서 바코드를 미리 켜 둔 상태였을 수 있음 | 없음 |
| 9 (2차) | `mponepass://` | COLD | `com.tms/.activity.home.MPHomeActivity` | 홈 + 혜택 팝업 2개. 바코드 없음 | 없음 |
| A10 | `mponepass://goOnePassMenu` | WARM | `com.tms/.activity.home.MPHomeActivity` | 메인 화면, 바코드 없음 | 없음 |
| A11 (1차) | `mponepass://native/barcode` | WARM | `com.tms/.activity.barcode.full.MPFullBarcodeActivity` | 큰 바코드 화면 | 없음 |
| A11 (2차) | `mponepass://native/barcode` | **COLD** | `com.tms/.activity.barcode.full.MPFullBarcodeActivity` | **팝업 없이 바로 바코드**. 바코드를 끄면 홈으로 가면서 혜택 팝업이 뜸 | 없음 |
| A12 | `mponepass://native/subscriptionbarcode` | WARM | `com.tms/.activity.home.MPHomeActivity` | 홈 + 팝업 2개 | 없음 |

### 바코드 직행 / 카드 지정
- **멤버십 바코드 직행: 가능** (`mponepass://native/barcode`. 앱이 꺼진 상태에서도 확인)
- **카드 지정: 없음.** T멤버십은 결제 카드 개념이 없는 멤버십 바코드이며, 결제수단을 고르는 파라미터나 extra를 찾지 못함

### 권장 intent:// 문자열
```
# 멤버십 바코드
intent://native/barcode#Intent;scheme=mponepass;package=com.tms;S.browser_fallback_url=https%3A%2F%2Fplay.google.com%2Fstore%2Fapps%2Fdetails%3Fid%3Dcom.tms;end

# 앱 홈
intent://goOnePassMenu#Intent;scheme=mponepass;package=com.tms;S.browser_fallback_url=https%3A%2F%2Fplay.google.com%2Fstore%2Fapps%2Fdetails%3Fid%3Dcom.tms;end
```

### 불확실한 점
- **A12 `subscriptionbarcode`는 T우주 구독 바코드일 수 있음.** 이건 사용자가 주소 이름만 보고 한 **추측**이며 확인되지 않음. 이 계정에는 구독 상품이 없어서, 그 때문에 바코드 없이 홈으로 간 것일 수 있음
- 9번 1차에서 바코드가 보인 것은 앱 상태(미리 켜 둔 바코드) 때문으로 보임. `mponepass://`는 홈 열기용으로만 쓸 것

---

## 4. 앱이 없을 때 동작 (모든 앱 공통)
- 위의 `intent://` 문자열은 모두 `package=`와 `S.browser_fallback_url=`(Play 스토어 상세 페이지, URL 인코딩)을 포함함
- 앱이 없으면 Chrome이 fallback URL로 이동함. fallback을 빼도 `package=`가 있으면 Chrome은 보통 Play 스토어로 이동함
- 실제로 앱을 지우거나 설치하는 시험은 하지 않음 (규칙)

---

## 5. 규칙 때문에 확인하지 못한 것
| 한계 | 원인이 된 규칙 | 영향 |
|---|---|---|
| `intent://` 문자열 자체를 Chrome에서 실행해 보지 못함. 시험은 `am start`로 원래 scheme URL만 실행함 | 탭·입력 금지 (Chrome에서 링크를 누를 수 없음) | 문법은 표준대로 만들었지만, 웹에서 실제로 동작하는지는 웹앱에서 한 번 확인 필요. Chrome은 사용자 동작(클릭)으로만 intent를 실행함 |
| 화면 내용을 직접 확인하지 못함 | 화면 캡처·덤프 금지 | 화면 설명은 모두 사용자의 답을 그대로 적음 |
| 카드 지정 값(`kard_key`, `modelId`)을 시험하지 못함 | 추측 값 시험 금지, 계정·결제 데이터 조회 금지 | 카드 지정 가능 여부는 "파라미터는 있으나 값을 얻을 방법 없음"으로 결론 |
| intent extra 확인 불가 | 디컴파일 금지 | 앱 코드가 읽는 extra 키는 확인하지 못함. dex에서 완성된 URL 문자열만 찾았기 때문에, 코드에서 조립하는 주소는 놓쳤을 수 있음 |
| 앱이 없을 때의 fallback 동작 | 설치·삭제 시험 금지 | 표준 Chrome 동작에 기대고 있음 |
| `am force-stop` 미사용 | 허용 명령 범위 | 앱 종료는 사용자가 직접 함 (A11 2차, 9번 2차) |

## 6. 그 밖의 참고
- 화면 결과는 한 기기·한 계정 기준임. 기본 결제수단, 마지막 사용 카드, 멤버십·구독 등록 여부에 따라 달라질 수 있음
- 시험한 모든 주소에서 인증 요구는 없었음. 단, 실제 결제 승인 단계(지문·PIN)는 진행하지 않음

## 7. KT멤버십·U+one (2026-12-02, TASK-28·29)

- 방법: 사용자 Windows 노트북 adb로 폰(`--user 0`)의 `dumpsys package` intent filter와 APK 문자열만 읽고, 사용자가 실행마다 승인한 주소를 `am start -W -a VIEW -c BROWSABLE`로 열었다. 화면 내용은 읽지 않았고, 도착 화면은 사용자가 보기 중에서 골랐다.
- 두 APK 모두 바코드 화면 주소를 찾지 못했다. U+one은 AppSealing으로 앱 코드가 암호화돼 있고, KT멤버십은 Allatori 난독화로 페이지 키 값이 보이지 않는다. 공개 문서·보도자료에도 없다.

| 앱 | 패키지·버전 | 등록된 BROWSABLE 주소 |
|---|---|---|
| KT멤버십 | `com.olleh.android.oc2` 26.10.01 | `.OllehScheme`: `ktmembership`·`ollehmembership` 등 / host `olleh`·`kakaolink`·`photobook_order`·`photobook_page_move` |
| U+one | `com.lguplus.mobile.cs` 7.0.33 | `ForwardActivity`: `upapp` / host `smsurl`·`cert`·`upluslogin`. `MainActivity`: `https://go.lguplus.com`·`lguplus.onelink.me`(App Link 검증됨) |

| 주소 | 시작 | 도착(사용자 확인) |
|---|---|---|
| `ktmembership://olleh`, `ollehmembership://olleh` | COLD | KT멤버십 홈. 홈에 한 번 누르는 [바코드] 버튼이 있다 |
| `upapp://smsurl`, `upapp://cert`(앞 탭 재사용이라 불확실) | COLD | 간편로그인(Chrome Custom Tab) → 사용자가 비밀번호 입력 → 홈 |
| `https://go.lguplus.com` | COLD | 간편로그인 → 홈. 하단 메뉴에 [혜택] 탭 |
| `https://go.lguplus.com/benefit` | COLD | 간편로그인 → 홈 (혜택 탭 아님) |
| `https://go.lguplus.com/?deep_link_value=%2Fbenefit` | WARM | 간편로그인 없이 홈 그대로. 콜드 시작에서는 다를 수 있음 |

- 채택: KT `ktmembership://olleh`(홈의 [바코드] 안내), U+ `https://go.lguplus.com`(App Link, 아래 [혜택] 탭 안내). U+one은 앱 프로세스가 새로 뜰 때마다 간편로그인을 요구하고, 이미 떠 있으면 생략한다.
- 확인하지 못한 것: 폰 Chrome에서 실제 버튼을 눌렀을 때의 동작, iOS(scheme·App Store ID `451095024`·`945578864`), 혜택 탭 직행 주소.

### 위젯·바로가기 조사 (2026-12-02, 2차)

- 방법: 노트북 adb. 사용자가 직접 누른 직후 `dumpsys activity activities`의 맨 위 기록(act·dat·cmp·flg)만 읽고, `aapt2 dump xmltree`로 manifest를 확인했다. dump는 사용자가 메모장으로 먼저 확인한 뒤 읽었다. extras 값은 읽지 않았다.
- 앱 바로가기: 두 앱 모두 static·dynamic·pinned 바로가기가 없다.
- U+one [혜택] 탭의 멤버십 바코드: 별도 화면 없이 `MainActivity` 안에서 보인다. 새 intent가 생기지 않아 주소로 열 수 없다.
- U+one 홈 위젯 바코드: `.homewidget.MembershipBarcodeActivity`(삼성 위젯용 `SamsungWidgetMembershipBarcodeActivity`도 있다)가 열린다. `exported=true`, singleInstance지만 intent-filter가 없고 위젯이 extras를 넣는다. Chrome은 `intent://`의 component를 지우므로 웹에서는 부를 수 없다.
- KT [바코드]: `.BankPayNoMainCardViewControl`이 열린다. 내보내지 않은 화면이고 `KPAY_BROADCAST` 권한이 걸려 있어 앱 밖에서 열 수 없다. KT 위젯(`.WidgetProvider` 1~3)은 누르지 않았다. 위젯이 같은 화면을 연다 해도 웹에서 부를 길은 없다.
- 결론: 두 앱 모두 웹에서 바코드로 바로 가는 주소가 없다. 지금의 앱 홈 + 누를 곳 안내를 유지한다.
- 후속(2026-12-02, 사용자 결정): KT·U+는 바코드 번호가 바뀌지 않으므로 결제 단계에서 저장한 번호로 바코드를 직접 그리고, 위 앱 링크는 보조로만 쓴다([결정](./DECISIONS.md)).

## 8. 삼성월렛 — '카드로 내기' (2026-12-02, TASK-30)
- 기기·앱: 같은 Galaxy Z Fold7, 삼성월렛 `com.samsung.android.spay` 6.1.16. 노트북 원격 세션이 adb로 시험했고, 명령마다 사용자가 승인했다. 화면은 사용자가 직접 보고 알려 줬다. 웹에서 부를 수 있는 주소 전체와 APK 문자열은 [삼성월렛 링크 목록](./samsung-wallet-links-2026-12.md)에 있다.
- 시험(`am start -a VIEW -c BROWSABLE`):

| 주소 | 모드 | 열린 Activity | 사용자가 본 화면 |
|---|---|---|---|
| `samsungpay://simplepay` | COLD·WARM | `.pay.SimplePayActivity` | 아무것도 안 뜸. 앱이 `onCreate`에서 충돌하고 다시 켜짐(홈 간편결제 손잡이가 1초쯤 깜빡임) |
| `samsungpay://launch?action=main` | COLD | `.ui.SpayMainActivity` → `.ui.HomeContainerActivity` | 월렛 홈. 이 기기는 홈이 결제 화면이라 카드가 올라오고 지문을 요청함. 충돌 없음 |
| `samsungpay://launch?action=main` | WARM | 같음 | COLD와 같음 |
| `samsungwallet://simplepay` | - | - | 같은 `SimplePayActivity`로 가서 같은 충돌이 날 것으로 보고 사용자가 건너뜀 |

- `simplepay` 충돌: `ArrayIndexOutOfBoundsException` in `CommonSimplePayActivity.isFromSideKey`. 사이드키·홈 손잡이 같은 내부 경로가 넣는 값을 기대한다. 시험 동안 충돌 기록이 28건 쌓였다(재시작 반복). 웹에서 쓰지 않는다.
- `am force-stop`을 하면 홈 간편결제 손잡이(`HintService`)도 사라지고 앱을 한 번 열어야 돌아온다.
- 결론: '카드로 내기'는 `intent://launch?action=main#Intent;scheme=samsungpay;package=com.samsung.android.spay;S.browser_fallback_url=…/app-missing?app=samsungwallet;end`로 연다. 카드는 지정할 수 없다(`action=selectcard&cardid=`의 값은 기기별 카드 식별값으로 보여 시험하지 않음). 홈이 결제 화면이 아닌 설정의 기기에서는 월렛 홈이 열릴 수 있다.
- 확인하지 못한 것: 폰 Chrome에서 `intent://` 버튼을 직접 누른 동작, 삼성월렛이 없는 기기의 fallback.

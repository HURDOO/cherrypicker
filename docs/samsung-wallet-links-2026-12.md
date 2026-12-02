# 삼성월렛 링크 목록 (참고)

- 조사일: 2026-12-02 (TASK-30)
- 기기: 사용자 Galaxy Z Fold7, 사용자 0. 노트북 원격 세션에서 adb로 조사했고, 사용자가 결과 파일을 메모장으로 확인한 뒤 넘겼다.
- 앱: 삼성월렛 `com.samsung.android.spay` 6.1.16 (versionCode 611600121, minSdk 31, targetSdk 37). 같은 기기에 `com.samsung.android.coldwalletservice`도 있다.
- 방법: `dumpsys package`의 Activity Resolver Table, base APK(dex·Manifest 12개 파일)의 문자열 검색. 디컴파일·앱 실행·화면 캡처는 하지 않았다. 긴 query 값은 `***`로 가렸다.
- 성격: 공식 문서가 없는 주소다. 앱 업데이트로 바뀔 수 있다. 결제 버튼에 쓰는 주소와 시험 결과는 [결제 앱 딥링크 조사 8절](./payment-app-deeplinks-2026-10.md)에 적는다. 이 문서는 나중에 삼성월렛 연동을 넓힐 때 볼 후보 목록이다(사용자 요청).

## 1. 웹에서 부를 수 있는 intent filter (VIEW + BROWSABLE)

| Activity | 주소 |
|---|---|
| `.common.deeplink.DeeplinkReceiverActivity` | `samsungwallet://launch`, `samsungpay://launch`, `samsungpay://addtowallet`, `allsamsungpay://launch`, `kakao404f99357f767ba7e7e1e1120b1a31fe://kakaolink`, `https://*.walletsvc.samsung.com`·`https://*.swallet.link`(path prefix `/wlt/Aqz68EBXSx6Mv9jsaZxzaA`, `/atw`, `/wlt/samsungpay`), `https://samsung.sellerd.kr`, `https://wallet-gift.mallpie.kr` |
| `.pay.SimplePayActivity` | `samsungpay://simplepay`, `samsungwallet://simplepay`, 같은 scheme의 `dkua` |
| `.onlinepay.ui.OnlinePayActivityKr` | `samsungpay://deeplink`, `samsungpay://onlinepay`, `samsungpay://phonebill` |
| `.pay.CardTaggingCompleteActivity` | `samsungwallet://dktransaction`, `samsungwallet://dktransaction-failed` |
| `.biometrics.appauth.WalletAppAuthActivity` | `samsungwallet://appauth` |
| `.applock.LockActivity` | `samsungwallet://applock` |
| `.vas.digitalassets.ui.ApplinkActivity` | `samsungwallet://digitalassets`, `https://*.walletsvc.samsung.com/wlt/digitalassets*` |
| `.common.deeplink.RedirectActivity` | `samsungwallet://redirect` |
| `.wearablewallet.exported.deeplink.DeepLinkActivity` | `wearablewallet://launch` |
| `.govid.presentation.sharesheet.alias.GovIdShareSheetActivity` | `mobileid://verify` |

BROWSABLE이 아니라 웹에서 부를 수 없는 것:

- `.biometrics.UseBiometricsActivity`: `samsungwallet://passauth`
- `.vas.membership.ui.MembershipRegistrationActivity`·`MembershipDetailActivity`(action `VIEW_CONTENTS_BY_DEEP_LINK`): `samsungpay://membership/launch/catalog/details*`, `/launch/card/details*`
- 데이터 없는 화면: `.ui.SpayMainActivity`(LAUNCHER), `.ui.online.OnlinePayActivity`, `GCCReceiverActivity`, `SettingsActivity`, `WalletSetupWizardActivity`, `PdiConsentActivity`

## 2. APK 안의 커스텀 scheme 문자열

`launch?action=` 주소는 1절의 `DeeplinkReceiverActivity`가 받는다. 아래는 APK에 있는 문자열일 뿐이고, 실제로 열어 본 것은 [결제 앱 딥링크 조사 8절](./payment-app-deeplinks-2026-10.md)의 항목뿐이다.

```text
intent://
samsungpass://launch?action=main&verify=
samsungpay://cameraqrscan?action=qr_scan&qrData=
samsungpay://internalweb
samsungpay://launch
samsungpay://launch?action=***
samsungpay://launch?action=***&token_id=
samsungpay://launch?action=addsamsungpaycard
samsungpay://launch?action=bloom&screen=application
samsungpay://launch?action=boardingpass&subAction=addKorailPaperless
samsungpay://launch?action=boardingpass&subAction=globalAdd
samsungpay://launch?action=cashback_history
samsungpay://launch?action=coupons
samsungpay://launch?action=coupons_add
samsungpay://launch?action=coupons_home
samsungpay://launch?action=deals
samsungpay://launch?action=deals&deal_filter=saved
samsungpay://launch?action=deals&deal_filter=search
samsungpay://launch?action=digitalassets&target=overview
samsungpay://launch?action=directcall&type=membership&act=showdetail&membershipId=
samsungpay://launch?action=each_announcement&eventcode=37sIddbvRoiYjSGM0gTHAw
samsungpay://launch?action=each_event&url=
samsungpay://launch?action=ev_charge&subAction=globalAdd
samsungpay://launch?action=events
samsungpay://launch?action=gearterms
samsungpay://launch?action=gotogiftmall&type=giftcard
samsungpay://launch?action=main
samsungpay://launch?action=main&tab=money
samsungpay://launch?action=main&type=perks
samsungpay://launch?action=mdoc_expiring_detail
samsungpay://launch?action=mdoc_register
samsungpay://launch?action=membership_add
samsungpay://launch?action=mobileadddetail&companycode=04
samsungpay://launch?action=payplanner
samsungpay://launch?action=payplanner&type=category_tab
samsungpay://launch?action=payplanner&type=date_tab
samsungpay://launch?action=payplanner&type=set_budget
samsungpay://launch?action=payplanner&type=store_tab
samsungpay://launch?action=privacy&tp=10
samsungpay://launch?action=provisioning&entry=wallet&redirect=
samsungpay://launch?action=registercard&type=credit
samsungpay://launch?action=registercard&type=credit&multidevice=skip
samsungpay://launch?action=registercard&type=membershipadd
samsungpay://launch?action=registercard&type=payaddcard
samsungpay://launch?action=registercard&type=transit
samsungpay://launch?action=rewards_detail
samsungpay://launch?action=rewards_join
samsungpay://launch?action=rewards_join&joindoneextra=start_home
samsungpay://launch?action=selectcard&cardid=
samsungpay://launch?action=settings
samsungpay://launch?action=settings&menu=about_samsungpay
samsungpay://launch?action=settings&menu=account_and_syncing&menu_second=add_events_to_calendar&highlight=on
samsungpay://launch?action=settings&menu=account_and_syncing&menu_second=samsung_account&highlight=on
samsungpay://launch?action=smartthings_list
samsungpay://launch?action=ticket&subAction=globalAdd
samsungpay://launch?action=usageTips&contentId=2041722409739290002
samsungpay://launch?action=usageTips&contentId=2041722409739290003
samsungpay://launch?action=usbpc_add
samsungpay://launch?action=usbpc_add_option
samsungpay://launch?action=viewcardlist&type=membership
samsungpay://launch/?action=perks&subAction=onboarding&entry_point=perks
samsungpay://launch/?action=perks&subAction=point_detail&entry_point=now_brief
samsungpay://membership/launch
samsungpay://supported-issuer-list
samsungwallet://launch?action=
samsungwallet://launch?action=settings&menu=***&highlight=on
samsungwallet://launch?action=settings&menu=privacy_policy_us
samsungwallet://passauth
spay://qr.spay/dana?data=
```

나중에 볼 만한 후보:

- `action=selectcard&cardid=`: 카드를 지정해 결제 화면을 여는 주소로 보인다. `cardid`는 사용자 기기의 카드 식별값으로 보이고 앱 밖에서 얻는 방법을 모른다. 값을 추측해서 시험하지 않는다.
- `action=viewcardlist&type=membership`, `action=directcall&type=membership&act=showdetail&membershipId=`: 삼성월렛에 등록한 멤버십 바코드
- `action=coupons`·`deals`·`main&type=perks`: 삼성월렛 쿠폰·혜택

## 3. host에 samsung·swallet·spay가 들어간 https 문자열

대부분 API·이미지·약관 주소다. 웹에서 앱을 여는 App Link는 1절의 것뿐이다.

```text
https://analytics-log.dev.mpay.samsung.com
https://dc.di.atlas.samsung.com
https://ers.samsungcloud.com/ers/v1/endpoints
https://ers.samsungcloudplatform.com/ers/v1/endpoints
https://gld.samsungmwallet.com/wallet/gld/features/wallet24
https://gpp.walletsvc.samsung.com/mcs/images/contents/wallet_intro_logo.png
https://images.samsung.com/kdp/apps/apps_overview/202509/logo/img_logo_samsungwallet.png
https://inwal.samsungpay.com/app/upgrade/flagshipappupgrade.json
https://kr-api.mcsvc.samsung.com
https://kr-api.stg.mcsvc.samsung.com
https://kr-mapi.mcsvc.samsung.com:443
https://kr-rd.mcsvc.samsung.com/statistics/click?ep=***
https://kr.mcsvc.samsung.com
https://kr.stg.mcsvc.samsung.com
https://kvkk-portal.samsung.com
https://linksharing.samsungcloud.com
https://montage-contents.samsungiotcloud.com/contents/bb99e765-2063-3b30-9fca-6a6fc111048b/brands/adddevice_brands_logo_samsung.png
https://mpay.ssp.samsung.com:443
https://privacy.samsung.com/
https://qr.samsungiots.com
https://regi.di.atlas.samsung.com
https://samsung-gcm.cashstar.com
https://samsung.curve.com
https://samsung.hectofinancial.co.kr/wallet/main
https://samsung.hectofinancial.co.kr/wallet/overseas
https://samsung.sellerd.kr
https://sdapla.privacy.samsung.com/privacy/
https://sdk.pushmessage.samsung.com(/baseUrl)
https://sdk.stg.pushmessage.samsung.com(/baseUrl)
https://shealth.samsung.com/deepLink?sc_id=
https://signin.samsung.com/key/
https://signine.samsungosp.com/key/
https://signins.samsungospdev.com/key/
https://stg-ers.samsungcloud.com/ers/v1/endpoints
https://store.samsung.com
https://us-api.mcsvc.samsung.com
https://us-api.stg.mcsvc.samsung.com
https://us-cdn-gpp.stg.mcsvc.samsung.com/stg/gpp_us/... (이미지 2개)
https://vas.samsungapps.com
https://www.samsung.com (+ /de/apps/samsung-wallet/faq/, /sec/support/your-service/ansTmr/, /us/account/privacy-policy/california/, /us/privacy/ccpa/)
```

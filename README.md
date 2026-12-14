# SVL Costing Web

> Phiên bản hiện tại: xem `package.json`. Lịch sử thay đổi từng bản: [CHANGELOG.md](CHANGELOG.md).

Bản web của **SVL Costing Master (Excel/VBA v30.9)**: tính giá thành sản xuất tháng ngay trong trình duyệt và lưu theo kỳ lên Firebase.

Ứng dụng mở tại: `https://nguyenhoangninh.github.io/svl-costing/`

## Phạm vi giai đoạn 1

| Bước | Nội dung | Trạng thái |
|---|---|---|
| STEP 1 | Import 21 báo cáo ERP (PC-P, PC-M, MI-P, MI-M, STOCK OUT, MR-P, MR-M × T/S/O) | Có trên web |
| STEP 2 | Phân bổ Stock Out NVL vào lô PC-P (quy tắc T/O/S) | Có trên web |
| STEP 2B | Sổ FG Stock Out / Rework (giữ dữ liệu nhập tay, B/F kỳ trước) | Có trên web |
| STEP 3A | Opening WIP (import / roll forward / validate) + Material WIP | Có trên web |
| STEP 3B | Điều chỉnh WIP trực tiếp (ERP map, INPUT, BUILD, duyệt, APPLY, sổ 632) | Có trên web |
| STEP 4 | Doanh thu, Price Master, FX/GL 622-627, phân bổ giá thành, đối chiếu, kiểm tra đơn giá lô | Có trên web |
| STEP 5R | Hàng bán bị trả lại: match invoice gốc, reverse COGS gốc, Returned FG Layer, Return Register & close control | Có trên web |
| STEP 5P | Dự phòng FG (TK 2294): nạp dự phòng đầu kỳ, biến động theo lớp (hoàn nhập bán / tiêu dùng / trả hàng, NRV), bút toán FAST; chuyển rework hiển thị riêng, chưa ghi sổ | Có trên web |
| STEP 5 | FG đầu kỳ theo lô, FIFO giá vốn, FIFO rework (5B), nhập–xuất–tồn, FG History, đóng kỳ, roll forward | Có trên web |
| Báo cáo | Tổng quan kỳ, Dashboard doanh thu & GP (theo khách hàng, GP %), Xưởng giá thành (tiến độ đóng kỳ) | Có trên web |

Engine ban đầu được port từ VBA v30.9 và vẫn giữ **legacy regression baseline** của kỳ 2026-08: **69.871/69.871** giá trị cho STEP 1–3A, **223.899/223.899** cho STEP 3B–4 và **99.522/99.522** cho STEP 5 tại baseline Excel tương ứng. Từ v1.8–v1.9, web có một số **approved accounting-policy controls chủ ý khác Excel cũ** (3B amount basis, Bill/B.L. recognition date, chronological Sales Return/Rework, hard validation, maker-checker). Vì vậy không được hiểu mọi khác biệt với workbook v30.9 là regression; cần phân biệt **Legacy Excel Parity** và **Approved Web Accounting Policy**.

## Cách dùng hằng tháng

1. **Tạo kỳ** (nút `+ Kỳ`). Nếu kỳ trước đã chạy STEP 3 trên web, Opening WIP và Rework WIP (B/F) được roll forward tự động.
2. **STEP 1**: kéo thả các file ERP (hoặc chọn cả thư mục). Tên file phải chứa loại báo cáo + hệ + kỳ, ví dụ `PC-M-T-202609.xlsx`, `STOCK OUT-O-2609.xlsx`. File khác kỳ bị chặn.
3. **STEP 2**: bấm *Chạy STEP 2*. Stock Out FG tự tách sang sổ 2B.
4. **2B**: cập nhật Rework Type / Status / Rework PC / Completed Qty… ngay trong bảng.
5. **Opening WIP**: roll forward từ kỳ trước hoặc import file Costing Master tháng trước → *Validate & lưu*.
6. **STEP 3**: bấm *Chạy STEP 3*, xem checkpoint và bảng WIP theo vật tư.
7. **STEP 3B**: *Đồng bộ INPUT* → *1 · BUILD / REFRESH* → tab CONTROL chọn APPROVE / HOLD cho từng vật tư → *2 · APPLY & SYNC* (không APPROVE dòng nào thì nhập lý do để đóng không điều chỉnh).
8. **4.1 Doanh thu & giá**: import file doanh thu (YTD / MONTHLY) → *Validate & Save* → tab Price Master → *Update Price Master*. Giá thủ công và danh sách SO dự phòng được giữ qua các kỳ.
9. **4.2 FX / GL**: nhập tỷ giá, GL 622, GL 627 của kỳ và các khoản phân bổ trực tiếp (nếu có).
10. **4.3 Phân bổ giá thành**: *Chạy STEP 4* → xem giá thành theo lô, đối chiếu, kiểm tra đơn giá lô.
11. **5.1 FG đầu kỳ**: roll forward từ FG cuối kỳ trước (kỳ trước phải đã đóng) hoặc import template → *Validate*.
12. **5.2 FIFO giá vốn**: *RUN FIFO COGS* (tự chạy luôn FIFO rework nếu sổ 2B có dòng). Nếu báo rework hoàn thành làm đổi giá thành STEP 4, chạy lại một lần nữa.
13. **5R Sales Return**: mở bước riêng để kiểm Return Register, Original Invoice, số lượng trả còn lại và COGS reversal. Nếu STEP 5R BLOCK thì chưa được đóng kỳ.
14. **5.3 FG History & đóng kỳ**: *BUILD FG HISTORY* → *CLOSE MONTH*. Sau đó tạo kỳ mới: FG đầu kỳ, Opening WIP, Rework WIP B/F, FG History, Sales DB, giá… được mang sang tự động.
15. Xuất Excel từng bảng hoặc cả kỳ khi cần lưu trữ.

**Chuyển từ Excel sang web:** *Kỳ, cloud & chuyển đổi → Nạp một kỳ từ file Costing Master (.xlsm)* đọc 21 sheet ERP, WIP_OPENING, sổ rework, các sheet STEP 3B / 4 / 5 (ERP map, quyết định duyệt, doanh thu, giá, GL, FG đầu kỳ, override, FG History), chạy lại STEP 2–5 và hiện bảng đối chiếu Web ↔ Excel.

## Thiết lập Firebase (một lần)

Ứng dụng dùng project Firebase riêng **SVL-Costing** (`svl-costing`). Dữ liệu giá thành nằm trong **Firestore** và bắt buộc đăng nhập Google.

1. Firebase Console → **Build → Firestore Database → Create database** (chọn vùng `asia-southeast1`, chế độ production).
2. Firestore → **Rules**: dán nội dung `firestore.rules` → **Publish**. Đây là bước release bắt buộc mỗi khi file rules thay đổi; deploy GitHub Pages không tự publish Firestore Rules. v1.10.1 sửa contract CLOSE/REOPEN; phải publish đúng `firestore.rules` của v1.10.1 trước khi deploy web v1.10.1.
3. **Authentication → Sign-in method → Google → Enable**.
4. **Authentication → Settings → Authorized domains → Add domain**: `nguyenhoangninh.github.io`.
5. Trong rules, thay `YOUR_EMAIL@gmail.com` bằng email Google của chủ sở hữu (luôn có quyền Quản trị). Người dùng khác được thêm/xoá ngay trên web: **Kỳ, cloud & chuyển đổi → Người dùng & phân quyền** (Quản trị / Chỉnh sửa / Chỉ xem).

**Gói Firebase: Spark (miễn phí), không nâng lên Blaze.** Ứng dụng chỉ dùng Authentication, Firestore và Firestore rules, nên chạy được trên Spark. Không có Cloud Functions; mọi kiểm soát phải nằm trong rules và trình duyệt. Hạn mức Firestore theo ví dụ trong tài liệu Firebase là khoảng 50.000 lượt đọc và 20.000 lượt ghi mỗi ngày; các hạn mức khác không được ghi ở trang đó. **Khi vượt hạn mức, Firebase tạm ngưng dịch vụ đó đến hết tháng**, nên cloud sync có thể dừng giữa kỳ. Hãy theo dõi **Firebase Console → Usage** trong tuần đầu sau khi publish rules.

Khi đã cấu hình Firebase, **phải đăng nhập** mới xem / sửa được dữ liệu. Muốn thử nghiệm không ảnh hưởng dữ liệu thật, mở `…/svl-costing/?sandbox=1`: dùng một cơ sở dữ liệu riêng trên máy, không đồng bộ cloud.

### Tự động publish rules (CI)

Sau khi merge vào `main`, job `rules` publish `firestore.rules` lên project `svl-costing`. Cần một lần:

1. Google Cloud Console → project `svl-costing` → **IAM & Admin → Service Accounts → Create service account** (ví dụ `ci-firestore-rules`).
2. Cấp role **Firebase Rules Admin** (`roles/firebaserules.admin`). Nếu bước deploy báo thiếu quyền dịch vụ, thêm **Service Usage Consumer**.
3. Trong service account → **Keys → Add key → Create new key → JSON**. Mở file JSON và copy toàn bộ nội dung.
4. GitHub repo → **Settings → Secrets and variables → Actions → New repository secret**:
   - `FIREBASE_SA_JSON`: nội dung file JSON ở bước 3.
   - `OWNER_EMAIL`: email Google của chủ sở hữu (chữ thường).
5. Xoá file JSON trên máy sau khi lưu secret. Không dán khoá vào chat, issue hay commit.
6. Vào **Actions** → lần chạy gần nhất trên `main` → **Re-run jobs** để job `rules` chạy với secret mới.

### Sao lưu và khôi phục Firestore (v1.14.92)

Workflow **Firestore backup** (`.github/workflows/backup.yml`) chạy mỗi thứ Hai 02:17 giờ Việt Nam (và chạy tay được ở **Actions → Firestore backup → Run workflow**). Nó đọc toàn bộ cơ sở dữ liệu (con trỏ kỳ, chunk, revision, phiếu duyệt, phân quyền, nhật ký audit, thông báo), nén, **mã hóa** rồi lưu làm artifact của lần chạy trong 90 ngày. Repo đang để public, nên không có passphrase thì workflow không ghi gì.

Cần một lần:

1. Google Cloud Console → **IAM** → service account đang dùng cho `FIREBASE_SA_JSON` → thêm role **Cloud Datastore Viewer** (`roles/datastore.viewer`) để đọc dữ liệu.
2. GitHub → **Settings → Secrets and variables → Actions → New repository secret** `BACKUP_PASSPHRASE`: một chuỗi dài, lưu bản giấy / trình quản lý mật khẩu ở nơi khác. **Mất passphrase là không giải mã được bản sao lưu.**
3. **Actions → Firestore backup → Run workflow** để chạy thử; tải artifact `firestore-backup` về.

Mỗi lần sao lưu đọc mọi tài liệu một lần (gói Spark: 50.000 lượt đọc / ngày), nên chỉ chạy hằng tuần.

Khôi phục (nên thử mỗi quý vào một project thử hoặc Emulator, không vào `svl-costing`):

```bash
openssl enc -d -aes-256-cbc -pbkdf2 -iter 200000 -in svl-costing-firestore-<ngày>.ndjson.gz.enc -out backup.ndjson.gz   # nhập passphrase
npm i --no-save firebase-admin@12
GOOGLE_APPLICATION_CREDENTIALS=sa-project-thu.json FIREBASE_PROJECT=<project-thu> node tools/firestore-backup.mjs restore backup.ndjson.gz
```

Công cụ từ chối ghi vào project `svl-costing` nếu không có `--to-production`. CI (job `e2e`) chạy `test/backup-roundtrip.mjs` trên Firestore Emulator mỗi lần: sao lưu → xóa sạch → khôi phục → dữ liệu giống hệt (timestamp, dữ liệu nhị phân của chunk, tham chiếu).

Kiểm tra: job `rules` phải hiện "Publish Firestore rules" thành công. Nếu thất bại, Firebase giữ nguyên rules cũ; xem log để biết lý do.

## Cài như ứng dụng trên iPhone / Android

SVL Costing là ứng dụng web cài được (PWA): có biểu tượng trên màn hình chính, mở toàn màn hình, xem được dữ liệu đã lưu khi mất mạng và tự cập nhật.

- **iPhone / iPad:** mở https://nguyenhoangninh.github.io/svl-costing/ bằng **Safari** → nút **Chia sẻ** → **Thêm vào MH chính** → **Thêm**.
- **Android:** mở bằng **Chrome** → menu **⋮** → **Cài đặt ứng dụng** (hoặc *Thêm vào màn hình chính*). Màn hình *Kỳ, cloud & chuyển đổi* có nút **Cài ứng dụng** khi trình duyệt hỗ trợ.
- **Máy tính:** biểu tượng cài đặt trên thanh địa chỉ Chrome / Edge.

Khi có phiên bản mới, ứng dụng hiện thanh **Cập nhật**. Khi mất mạng: xem được dữ liệu trên máy (chỉ xem); đăng nhập và đồng bộ cloud cần có mạng.

## Kiểm soát (theo audit 01/10/2026)

| Kiểm soát | Cách hoạt động |
|---|---|
| Chuỗi freshness (F-01) | STEP 4 OUTDATED khi STEP 2/3A cần chạy lại, input 3B đổi sau BUILD, Price Master chưa CURRENT hoặc FX/GL/phân bổ trực tiếp đổi. STEP 5 OUTDATED khi STEP 4 không CURRENT/PASS → không build history, không đóng kỳ. |
| Khoá kỳ (F-02) | Kỳ đã đóng: mọi ô nhập, nút chạy, import đều bị khoá, kể cả ở tầng lưu dữ liệu. Chỉ Quản trị mở lại kỳ (bắt buộc ghi lý do). |
| Dòng doanh thu lặp (F-03) | Dòng giống hệt nhau trong kỳ phải được xác nhận *Dòng thật* / *Trùng – loại* ở 4.1 → Nghi trùng trước khi đóng kỳ. |
| Duyệt 3B (F-04) | BUILD lưu dấu vân tay INPUT + ERP map; đổi basis / phương án / override sau BUILD thì APPLY và STEP 4 bị chặn đến khi BUILD lại. |
| Thay Sales DB (F-05) | MONTHLY thay cả tháng; YTD thay từ 01/01 đến hết kỳ giá thành. Có hộp xác nhận số dòng thay / thêm. |
| Quyền (F-07, F-08) | Chưa đăng nhập: không thấy dữ liệu. Chỉ Quản trị xoá kỳ (rules + giao diện). |
| Đồng bộ cloud (F-09, F-10, F-13) | Lưu cloud có số bản (rev) và chỉ ghi khi cloud chưa bị người khác cập nhật; ghi khối mới trước rồi mới chuyển danh mục → mất mạng giữa chừng không làm hỏng bản cloud. Chỉ báo "đã lưu" khi cloud xác nhận. |
| Nhật ký bất biến (F-14) | Mỗi thao tác ghi thêm vào `svl_costing_audit` (không ai sửa / xoá được); xem ở *Nhật ký → Xem nhật ký cloud*. |
| Máy dùng chung (F-15) | Khi đăng xuất được hỏi có xoá dữ liệu trên máy không; có nút *Xoá dữ liệu trên máy này*. |
| Nhập số (F-16) | Ô số chấp nhận 26300, 1,5, 15.506.701.812, 1,234.56…; số mơ hồ như 26.300 bị hỏi lại. |
| CI (F-12) | GitHub Actions kiểm tra cú pháp + bộ test kiểm soát tổng hợp (`test/unit.mjs`) mỗi lần đẩy code. Test đối chiếu Excel (`npm run test:golden`) chạy với dữ liệu thật ngoài repo. |

### Bổ sung theo audit 02/10/2026 (nhóm A – không đổi số giá thành)

| Kiểm soát | Cách hoạt động |
|---|---|
| Freshness theo phân bổ (F-02, F-03) | STEP 4 OUTDATED khi một dòng 622/627 trực tiếp đổi PC/sản phẩm dù tổng không đổi. STEP 5 OUTDATED khi giá thành từng lô ở STEP 4 đổi (3B / rework chuyển giữa các lô) hoặc khi sửa lựa chọn xử lý FIFO (override). |
| Chuyển kỳ (F-06) | Opening WIP / Rework B/F chỉ tự chuyển từ kỳ đã ĐÓNG (Rework lấy từ số lưu trữ lúc đóng kỳ). Kỳ trước chưa đóng: phải nhập lý do. Số đã chuyển lưu dấu nguồn; kỳ trước đổi sau đó → Control Center báo và chặn đóng kỳ đến khi roll forward lại. |
| Ngày Sales / ERP (F-05, F-10, F-23) | Sales thiếu/sai Recognition Date hoặc Bill Date được cung cấp nhưng invalid bị BLOCK ngay tại Validate & Save. ERP transaction có ngày ngoài kỳ, trống, invalid hoặc thiếu cột Date bị BLOCK trước STEP 2. |
| Đóng kỳ (F-16, F-25) | Chỉ Quản trị được CLOSE MONTH. Cloud phải xác nhận revision đóng kỳ. Kỳ CLOSED không được update/delete/chỉnh chunks; Admin phải REOPEN thành một revision riêng trước. Không được reopen kỳ trước khi kỳ kế tiếp còn CLOSED. **Phải Publish `firestore.rules` cùng release.** |
| Nhật ký cloud (F-26) | Tải đủ mọi sự kiện của kỳ theo trang, sắp theo giờ server. |
| Cầu nối 154 (F-17) | STEP 5 checkpoint 15a = công thức F200 của Excel (WIP đầu kỳ + B/F + MI + Stock Out + 622 + 627 + FG đi rework − MR − nhập kho − WIP cuối − rework WIP cuối). |
| Exception controls (F-10…F-24) | File NO DATA có số liệu bị từ chối; Stock Out fallback rộng >5% phải Admin duyệt; vật tư đổi ERP cần xác nhận; future SO price / Manual Price overlap / Manual Price chưa duyệt làm BLOCK Price Master; STRICT_DATE cảnh báo lớp sản xuất không có ngày; hệ S vẫn được hiển thị memo để kiểm tra scope. |

### Quyết định của chủ quy trình 02/10/2026 (v1.8)

| Nội dung | Cách hoạt động |
|---|---|
| Chặn theo 3B (F-07) | STEP 4 và CLOSE MONTH bị chặn khi: còn WIP âm chưa đưa vào 3B, chưa BUILD / BUILD cũ, còn dòng chưa quyết định, đã APPROVE chưa APPLY. Riêng đóng kỳ: mọi bút toán DIRECT_632 phải RECORDED. |
| Đối chiếu FAST (F-17) | STEP 5.3 → *Đối chiếu FAST*: nhập 154, 155, 632, 511. Lệch >1 VND phải được **Admin khác người nhập FAST** xác nhận kèm giải trình (kiểm tra trên trình duyệt, xem *Bảo mật dữ liệu*); approval được bind vào figures và tự hết hiệu lực khi số đổi. |
| 3B theo giá trị (F-01) | ACTUAL_USAGE chia theo giá trị tiêu hao PC-M (Total Cost). Chọn lại "theo số lượng" ở màn hình 3B nếu cần; kỳ chuyển từ Excel giữ cách cũ để khớp file. |
| FIFO theo ngày (F-04) | STRICT_DATE: dòng bán và phiếu xuất rework chạy chung theo ngày; mỗi sự kiện chỉ dùng lớp có ngày ≤ ngày của nó. MONTHLY giữ như Excel, có cảnh báo khi rework lấy lớp hoàn thành sau ngày xuất. |
| Ngày Bill (F-08) | Nếu file có giá trị *Bill/B.L. Date* thì đây là Recognition Date bắt buộc; Bill Date invalid hoặc sau kỳ bị BLOCK. Chỉ fallback Invoice Date khi Bill Date thực sự trống. YTD Sales DB không được replace quá ngày cuối kỳ giá thành. |
| Hàng bán trả lại (F-09) | Chỉ `Transaction Type = SALES RETURN` mới tạo physical return. Bắt buộc STRICT_DATE. Nếu nhập Original Invoice No. mà không tìm thấy thì **không fallback**; nếu để trống chỉ auto-match khi có đúng một candidate cùng khách–sản phẩm. Nhiều line cùng invoice-product được cộng gộp; cumulative return không vượt sold qty. Return reversal được ghi âm vào FG History để net COGS/632 reconcile. Credit Note không tạo FG movement. |
| NRV (F-14) | NRV = giá bán × tỷ giá × (1 − 1,5% chi phí bán hàng; chỉnh được). Nếu có provision proposed >1 VND, CLOSE MONTH bị chặn cho tới khi Admin chọn `RECORDED` (kèm Accounting Ref) hoặc `NO ADJUSTMENT APPROVED` (kèm giải trình). Decision key đổi khi layer/price/NRV thay đổi. |
| Truy xuất qua các kỳ | Tab *Qua các kỳ*: giá thành, giá vốn, giá bán / sp 6 kỳ gần nhất, có biểu đồ. |
| Kiểm thử | CI chạy syntax + `test/unit.mjs` + `test/synth.mjs`: STEP 2→5, MONTHLY/STRICT_DATE, Sales Return→FG History, Credit Note, return cap, zero-production, ERP/Sales date integrity, 3B, Rework, NRV, FAST bridge và snapshot synthetic. Golden Excel tests vẫn cần fixtures thật ngoài repo. |

**Phát hành:** GitHub Pages dùng workflow CI; job deploy phụ thuộc job checks và chỉ chạy trên `main`. Khi thay `firestore.rules`, web deploy PASS chưa đủ — phải Publish rules lên Firebase và xác minh cloud access/close/reopen bằng tài khoản thử trước khi coi release hoàn tất.

## Governance v1.9

- **STEP 2 fallback trọng yếu:** fallback rộng >5% tổng Stock Out phân bổ sẽ BLOCK cho tới khi Admin xác nhận lý do.
- **Manual Price:** chỉnh sửa reset approval; `Approved By` lấy từ tài khoản đang đăng nhập trên trình duyệt, không nhập tay; việc chặn maker tự approve chỉ có trên giao diện (xem *Bảo mật dữ liệu*).
- **Direct 622/627:** dòng Active bắt buộc Reason / Evidence và maker-checker approval (kiểm tra trên trình duyệt); thay đổi allocation reset approval.
- **FAST difference:** Admin approver phải khác người nhập FAST (kiểm tra trên trình duyệt).
- **Đơn giá vốn nhập tay (STEP 5R):** biên nhận trong `svl_costing_periods/{kỳ}/approvals`; Firestore rules chặn người gửi tự duyệt, định danh lấy từ tài khoản đăng nhập; giá trị đã duyệt phải khớp đúng bản hiện tại (kiểm tra trên trình duyệt).
- **Cloud revision:** mỗi cloud commit tạo manifest hash + immutable revision document; superseded content-addressed chunks được giữ để phục vụ trace/retention.
- **CLOSED period:** không xoá trực tiếp; phải REOPEN trước và để lại revision/audit trail.
- **NRV:** period có provision proposed phải có accounting decision trước Close.

## Bảo mật dữ liệu

- Repo này chỉ chứa **code**. Không commit file ERP, file Costing Master hay dữ liệu xuất ra (`.gitignore` đã chặn `*.xlsx`, `*.xlsm`, `*.xls`).
- File ERP được đọc ngay trong trình duyệt; dữ liệu lên cloud được nén gzip, chia khối ≤700 KB trong `svl_costing_periods/{kỳ}/chunks`.
- API key Firebase trong `src/config.js` là định danh công khai, không phải mật khẩu; quyền truy cập do Firestore rules quyết định.
- **Giới hạn đã biết (gói Spark, không Cloud Functions):** duyệt đơn giá nhập tay STEP 5R có biên nhận trong Firestore; rules kiểm tra người duyệt khác người gửi, nhưng giá trị đơn giá do trình duyệt đối chiếu. Các kiểm soát khác (duyệt chênh lệch FAST, duyệt 3B, duyệt dòng Direct 622/627) vẫn chỉ được kiểm tra trong trình duyệt; người có quyền ghi có thể bỏ qua. Firestore rules chỉ chặn ghi trái vai trò (viewer / editor / admin) và mọi thay đổi trên kỳ đã CLOSED.

## Phát hành một bản mới

1. Ghi mục mới ở đầu `CHANGELOG.md` (`> **vX.Y.Z (dd/mm/yyyy):** …`).
2. `npm version X.Y.Z --no-git-tag-version` – đổi `package.json` và tự ghi số phiên bản vào `src/config.js`, `sw.js`.
3. `npm test` và `node test/release-contract.mjs`; mở PR. CI chạy test trình duyệt song song; merge vào `main` thì deploy.

## Cấu trúc

```
index.html            giao diện + CSS
src/app.js            trạng thái, các màn hình, thao tác
src/engine/           engine tính toán (thuần JS, chạy được cả Node)
  util.js             HeaderCol/LastDataRow/SafeCellText… (bản port VBA)
  step1.js            nhận diện file, dò dòng tiêu đề, checklist 21 báo cáo
  step2.js            phân bổ Stock Out, tách FG, sổ Rework 2B
  step3.js            Opening WIP, Material WIP
  controls.js         checkpoint Control Center
src/store.js          IndexedDB + Firestore (nén, chia khối)
src/worker.js         đọc Excel trong Web Worker
lib/                  SheetJS 0.18.5 (Apache-2.0)
test/verify.mjs       kiểm thử hồi quy engine với file Excel (verify2: STEP 3B–4, verify5: STEP 5)
```

Chạy kiểm thử (cần file Costing Master và thư mục file ERP của kỳ):

```
npm install
node test/verify.mjs path/to/SVL_Costing_Master.xlsm path/to/erp-folder
```

  
## Cấp quyền chuông thông báo (v1.14.43+)

Trường hợp website hiển thị **Missing or insufficient permissions** ở Notification Center, nguyên nhân thường là Firestore Security Rules đã triển khai chưa có hai match `svl_costing_notifications` và `svl_costing_notification_reads`. Mã nguồn web / GitHub Pages và Rules là hai quá trình triển khai tách biệt. **Không đổi `allow read, write: if true`**, vì dữ liệu kế toán là dữ liệu hạn chế quyền truy cập.

1. Vào [Firebase Console – Cloud Firestore Rules](https://console.firebase.google.com/project/svl-costing/firestore/rules) bằng tài khoản có quyền chỉnh sửa Rules.
2. So sánh Rules hiện hành với [firestore.rules trên GitHub](https://github.com/nguyenhoangninh/svl-costing/blob/main/firestore.rules), đảm bảo có cả hai block `match /svl_costing_notifications/{id}` và `match /svl_costing_notification_reads/{uid}`; GIỮ NGUYÊN owner email và các quyền khác đang hoạt động. Nếu dùng CI, hãy kiểm tra riêng GitHub Actions → CI → job **rules** có thực sự chạy bước **Publish Firestore rules** hay đã **SKIP_RULES** vì thiếu secrets `FIREBASE_SA_JSON` hoặc `OWNER_EMAIL`.
3. Xuất bản Rules, chờ Firebase áp dụng, tải lại website; mở hai tài khoản để test Step 3B, Close/Reopen, đánh dấu đã đọc. Đừng dùng Rules của repo chưa thay owner placeholder `YOUR_EMAIL@gmail.com` để thay thế toàn bộ Rules production một cách mù quáng.

Chế độ dự phòng v1.14.44 chỉ hiển thị **tóm tắt revision** lấy từ `svl_costing_periods`. Nó không thay thế notification chi tiết: phải publish Rules chính xác để đạt đủ yêu cầu Giai đoạn 1 và 2. Các quyền hiện có của `svl_costing_periods`, audit, revisions, approvals vẫn phải giữ nguyên.

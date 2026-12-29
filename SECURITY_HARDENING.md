# Hướng dẫn Khóa Bảo mật `svl-costing` & Chuyển sang Repo Private Miễn phí

## 1. Kiểm tra Rules trên Firebase Console (`svl-costing`)
1. Mở [Firebase Console](https://console.firebase.google.com/) → chọn dự án **`svl-costing`**.
2. Vào **Firestore Database → Rules**: đảm bảo đã thay `'YOUR_EMAIL@gmail.com'` bằng đúng email Google quản trị của bạn và đã bấm **Publish** bản `firestore.rules` khóa chặt (không có `allow read, write: if true`).
3. Vào **Authentication → Settings → Authorized domains**: chỉ giữ lại domain chính thức (`svl-costing.web.app`, `svl-costing.firebaseapp.com`).

## 2. Giới hạn HTTP Referrer cho API Key trên Google Cloud Console
1. Vào [Google Cloud Console → Credentials](https://console.cloud.google.com/apis/credentials) (dự án `svl-costing`).
2. Chọn **Browser key (`AIzaSy...`)** → **Application restrictions → Websites**: chỉ cho phép `https://svl-costing.web.app/*` và `https://svl-costing.firebaseapp.com/*`.
3. **API restrictions**: chỉ cho phép *Cloud Firestore API*, *Identity Toolkit API*, *Token Service API*, *Firebase Installations API*.

## 3. Chuyển GitHub sang Private + Host miễn phí 0 đồng
- **Cách 1 (Firebase Hosting):** tạo Service Account key của dự án `svl-costing`, dán vào GitHub repo → *Settings → Secrets → Actions* tên `FIREBASE_SERVICE_ACCOUNT_SVL_COSTING`, chạy workflow **Deploy Firebase Hosting**, kiểm tra `https://svl-costing.web.app` rồi chuyển repo sang **Private**.
- **Cách 2 (Cloudflare Pages):** kết nối repo Private trực tiếp trên Cloudflare Pages (miễn phí 100%), thêm domain `*.pages.dev` vào Authorized domains rồi chuyển repo sang **Private**.

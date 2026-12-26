# COGI — Đặc tả Page Builder và chỉ thị triển khai cho Copilot
Ngày 22/12/2026 · Bản chốt kiến trúc theo trao đổi với anh Nguyễn Đức Dân

## 1. Mục tiêu
Xây dựng một chức năng quản trị Page Builder thống nhất và bộ máy thực thi trang dùng chung cho COGI trên Strapi v5, React/Vite, PostgreSQL. Áp dụng cho web công khai của mọi tenant, kể cả COGI và Đại học Công Đoàn (dhcd, không phải hcct). Dựng web nhanh từ các module tái sử dụng; tận dụng dữ liệu và API sẵn có, viết lại phần không phù hợp khi cần. Kiến trúc đích ưu tiên hơn việc cố giữ cấu trúc cũ. Chưa tự chuyển đổi hoặc phá bỏ các trang đang hoạt động.

## 2. Mô hình nền tảng đã thống nhất
- Site thuộc tenant, gồm nhiều Page; trang chủ cũng là một Page.
- Page có slug, cấu hình, danh sách dòng có thứ tự. Mỗi dòng có các cột/ô có thứ tự, mỗi ô là module instance hoặc nested rows.
- Page Builder quyết định bố cục bên ngoài; module tự bố trí nội dung bên trong. Không bắt buộc có loại Header/Footer riêng: một instance Custom HTML, slider hoặc bài viết có thể dùng ở vị trí header; footer cũng tương tự. Menu là một module.
- Không bắt buộc một layout header/footer cố định bên ngoài Page. Có thể tạo mẫu page chứa các vùng dùng chung để tái sử dụng.
- Module loại (Module Type) là mã nguồn/component tái sử dụng. Module instance là một lần đặt module trên page, với mã định danh ổn định, cấu hình và tham số riêng. Không nhầm với module nghiệp vụ backend.
- Mỗi lần thêm hoặc sao chép thành instance mới phải cấp mã mới; di chuyển hoặc chỉnh sửa instance hiện hữu giữ mã cũ. Mã duy nhất trong phạm vi page; ưu tiên định danh ngắn, an toàn cho URL và không tái sử dụng tùy tiện.
- Page Template hoặc page hiện hữu là điểm bắt đầu để tạo page mới. Hỗ trợ tạo trắng, tạo từ page/template, chỉ copy layout (dòng/ô/style/responsive), copy cả layout và module/config, sau đó sửa/xóa/gắn module độc lập với page nguồn. Các liên kết nguồn dữ liệu dùng chung có thể giữ nguyên; không tự tạo bản sao bài viết/menu/file. Không cần xây một kho module dùng chung phức tạp làm điều kiện tiên quyết. Cơ chế kế thừa template sống hoặc đồng bộ bố cục hàng loạt là cải tiến nếu cần, không mặc định biến thao tác copy thành liên kết sống.
- Một tenant có thể có nhiều domain là alias; route và chức năng trên các domain tương đương. Không phân tách quyền/module theo hostname.

## 3. Layout, responsive và cấu hình trình bày
Quản trị viên tạo page, chọn số dòng ban đầu, định nghĩa cột từng dòng, gắn module vào từng ô. Sau đó thêm/bớt/di chuyển dòng và ô, sửa cấu hình, xem trước desktop/mobile bằng Visual Editor toàn màn hình.
- Responsive xử lý tập trung: mỗi dòng có thể bố trí các cột khác nhau theo viewport. Ví dụ desktop 3 cột, tablet 2, mobile xếp dọc; cho phép quy định tỷ lệ cột, thứ tự và khoảng cách hợp lý. Không tạo page riêng cho mobile.
- Cấu hình giao diện page/dòng/ô: nền (màu, ảnh, độ trong suốt nền), màu chữ, viền (màu, độ dày, kiểu), bo góc, margin/padding/gap phù hợp. Nếu bỏ trống dùng mặc định/kế thừa từ cấp cha hoặc theme toàn cục theo quy ước nhất quán; thiết lập riêng ưu tiên trong phạm vi của nó. Cần phân biệt bỏ trống với giá trị 0, transparent hoặc none. Không làm màu riêng lan sang ô kế bên.
- CSS Grid/Flex và wrapper của ô áp đặt giới hạn chiều rộng; tránh nội dung ép giãn grid bằng min-width:0/minmax(0,...) khi phù hợp. Module tự responsive theo chiều rộng được cấp (có thể dùng container queries); ảnh và media co vừa khung. Nội dung quá rộng hoặc chiều cao bị giới hạn có thể cuộn/cắt theo cấu hình, không lấn sang ô khác. Bảo vệ biên ô kể cả với HTML tùy chỉnh đã kiểm soát.
- Chiều cao mặc định tự thích ứng nội dung; khi một module cao lên, các dòng dưới dịch xuống theo layout/reflow, không gọi lại API. Cần tránh giật khi tải (skeleton/giữ chiều cao tạm); hiệu ứng mượt là tùy chọn, không làm phức tạp MVP. Không mặc định ép chiều cao bằng nhau nếu không cần.
- Custom HTML phải sanitize và cô lập CSS; không cho JS tùy ý chạy trong ngữ cảnh trang. HTML phức tạp không được phá layout, XSS, truy cập dữ liệu hoặc thao túng module khác.

## 4. Chuẩn giao tiếp Module Registry / Module Contract
Một bộ registry được kiểm soát trong mã nguồn ánh xạ moduleType → component và metadata/schema tham số. Thêm module mới bằng đăng ký; không viết nhánh riêng cho từng module trong Page Runtime.
Mỗi loại module khai báo:
- Mã loại, tên hiển thị, component, phiên bản schema nếu cần.
- Đầu vào có kiểu dữ liệu, required/default, kiểm tra hợp lệ, nhãn/giao diện cấu hình; phân biệt tùy chọn trình bày và dữ liệu.
- Tham số nào có thể lấy từ route hoặc query, tham số nào chỉ nhận giá trị cấu hình. Có quyền chọn nguồn theo instance trong phạm vi schema cho phép.
- Tại runtime nhận params đã giải quyết, context cần dùng (tenant, route công khai, instanceId nếu cần), và callback updateParams phù hợp. Module không phải tự ghép namespace hoặc biết page có module nào khác.
- Module tự gọi API và tự render, tự quản lý loading/error/empty/local state, không đọc state riêng của instance khác. Không bắt mọi thao tác phải ghi URL.
- Không lấy dữ liệu nội bộ hoặc quyền truy cập từ query; backend kiểm tra phân quyền và tenant scope độc lập.

## 5. Page Runtime — cơ chế load trang
Route đích: /page/:slug trên domain resolve về tenant; phối hợp route /t/:tenantCode hiện hành khi cần. Route slug của page khác với slug của category/article. Không gây xung đột route đang có. Trang chủ có thể map tới page được đánh dấu home; chưa tự đổi homepage hiện tại.
Public resolver và presentation layout phải tách vai trò: resolver quyết định dùng Page Builder hay Legacy Public Web ở tầng route ổn định, không để Runtime con điều khiển mount/unmount layout cha. Trạng thái loading của resolver không render tạm layout legacy rồi chuyển sang layout Page Builder.
1. Resolve tenant từ cơ chế hiện hành, xác định page theo (tenant, slug).
2. Lấy định nghĩa page đã publish (hoặc bản preview khi có quyền); dựng đúng dòng/ô.
3. Đọc các module instance đã lưu và resolve loại component qua registry.
4. Phân tích URL qua router, tách query theo instance ID. Chỉ nhận tham số được schema/binding cho phép.
5. Resolve tham số đúng instance: mặc định loại module → giá trị riêng trong page → giá trị route/query hợp lệ nếu được khai báo cho phép. Nguồn cố định không bị query tự ý ghi đè. Thiếu tham số bắt buộc báo lỗi cấu hình rõ ràng; query không hợp lệ xử lý theo schema, không phá trang.
6. Truyền giá trị đã resolve qua props/context và callback riêng của instance; instance tự lấy dữ liệu, không cần biết URL thô của các module khác.
7. Giữ React key ổn định bằng instance ID. Khi chỉ query thay đổi, không remount page/module, không fetch lại định nghĩa page nếu route slug/tenant không đổi. Các module có tham số thực sự đổi mới refetch dữ liệu tương ứng; việc render React lại không đồng nghĩa tải API lại. Module có thể dùng memo và dependency theo giá trị thực hoặc query key chuẩn hóa. Không đặt toàn bộ object URL vào dependency của tất cả module.
8. Khi đổi page slug hoặc tenant, resolve đúng page mới và tách scope cache. Không trộn tenant.

## 6. Query namespace, callback và luồng tương tác
Không nhét toàn bộ cấu hình mặc định vào URL khi lần đầu vào page. Query chỉ cần ghi trạng thái công khai cần chia sẻ/khôi phục. Mỗi instance có namespace ổn định, ví dụ m101_q, m101_page; dùng URLSearchParams/React Router để encode/decode. Các query route toàn cục có quy ước riêng, không nhầm với query instance.
Ví dụ page /page/xyz có hai Category:
- m101: slug cố định tuyen-sinh, q mặc định rỗng, page=1, pageSize=10.
- m102: slug cố định hoat-dong, q mặc định rỗng, page=1, pageSize=10.
- Mở /page/xyz: cả hai chạy mặc định; URL không cần query.
- Search trong m102: /page/xyz?m102_q=hoi-thao ; page của m102 về 1 (có thể bỏ key bằng mặc định).
- Next trong m102: /page/xyz?m102_q=hoi-thao&m102_page=2.
- Search trong m101: /page/xyz?m102_q=hoi-thao&m102_page=2&m101_q=nam-hoc . Giữ toàn bộ tham số hợp lệ trước đó; m101 về page 1.
- Refresh, copy link hoặc Back/Forward phục hồi đúng trạng thái theo URL và mặc định của page.
Callback khái niệm updateParams({q: keyword, page: 1}) được runtime bind sẵn theo instance, không bắt dev tự ghép mã m101. Module gửi thay đổi, runtime kiểm tra, merge với URL mới nhất, chỉ thay đổi nhóm thuộc instance, giữ các query khác. Hỗ trợ xóa/reset tham số về mặc định; merge đồng thời không làm mất cập nhật của instance khác. Không điều hướng khi giá trị không đổi.
- Dùng React Router navigation/search params + History API, không window.location reload hoặc submit form native. Back/Forward phải hoạt động; push cho thao tác đã xác nhận, replace cho thay đổi tạm khi cần.
- Sau khi URL đổi, runtime giải tham số mới; module nhận đầu vào mới rồi gọi API một lần theo query key mới, tránh vừa gọi tại onClick vừa gọi tại effect. Module khác không gọi API nếu bộ đầu vào dữ liệu không đổi. Nếu cả hai chủ đích cùng phụ thuộc tham số route chung, cả hai có thể cập nhật.
- Local state cho text đang gõ, đóng/mở menu/modal, slideshow, trạng thái loading... Không đưa dữ liệu nhạy cảm, token, nội dung form riêng tư hoặc mọi thao tác nhỏ lên URL. Tìm kiếm/phân trang công khai ưu tiên URL state. Liên module nếu thật sự cần, về sau dùng binding/context được định nghĩa rõ thay vì phụ thuộc trực tiếp.

## 7. Module thiết yếu ban đầu
Tận dụng API/domain hiện có, không nhân bản kho bài viết hoặc tài nguyên:
- Custom HTML: soạn nội dung tĩnh, ví dụ header/footer; sanitize.
- Menu: cấu hình menu đa cấp, active theo route/đường dẫn hiện tại (quy tắc exact/prefix phù hợp), không đọc state của Category.
- Category Article List: categorySlug (cố định hoặc binding route/query theo cấu hình), q, page, pageSize; có tùy chọn tìm kiếm, phân trang, cách hiển thị; link detail theo route tương ứng.
- Article Detail: articleSlug từ nguồn được khai báo, tải bài tương ứng.
- Slider/banner và Resource List/Detail theo nhu cầu web thực tế; reuse dữ liệu/nguồn có sẵn. Không trì hoãn runtime vì chưa đầy đủ module phụ.
Có thể dùng một page động cho nhiều category qua route được định nghĩa rõ, hoặc cấu hình category cố định trong page. Đề xuất mở rộng route/binding phù hợp code hiện hành; chưa tự quyết định canonical URL chính thức ngoài /page/:slug.

## 8. Hiệu năng và vận hành
- Ưu tiên nhanh, dễ hiểu, dùng lại dữ liệu. Không over-engineering cache ngay từ đầu, nhưng tránh request thừa và remount; có thể cache định nghĩa page theo tenant/slug/version, dữ liệu menu và header chung, cache query theo tenant + params; invalidation khi publish/sửa dữ liệu.
- Tận dụng storage, Article, Category, Menu, Resource, API, permission hiện có. Không tự migrate hoặc xóa dữ liệu legacy. Thay đổi schema bổ sung có kiểm soát, bảo toàn route cũ.
- Có trạng thái preview/publish; chưa ổn thì chưa đưa lên production. Kiến trúc mới áp dụng cả web COGI và dhcd; không viết renderer riêng mỗi tenant. Cần kiểm tra isolation module, tenant và bảo mật HTML.

## 9. Chỉ thị cho Copilot — thực thi tăng tốc
Đọc tài liệu này là nguồn yêu cầu kiến trúc. Làm việc trực tiếp trên repository COGI hiện tại.
1. Rà soát vừa đủ: tìm entity/chức năng Page đang có, public router/tenant resolver, component/API Article/Category/Menu/Resource, quản trị và storage. Đánh giá nhanh cái gì dùng lại, cái gì viết lại; không dành nhiều vòng khảo sát hoặc dừng lại xin duyệt từng tiểu bước. Không giả định tên bảng/file trong tài liệu là đang tồn tại.
2. Triển khai ngay chức năng Page Builder thống nhất, model/schemas, quản trị dòng/ô/module/config, responsive và thao tác tạo/copy page. Giữ các route/chức năng cũ đang phục vụ khách hàng. Các tên kỹ thuật trong tài liệu là quy ước đề xuất, chọn tên tương thích codebase.
3. Viết Module Registry và Page Runtime tổng quát, namespace/query resolver + scoped update callback, use stable IDs. Tạo route /page/:slug và nối tenant resolver. Runtime/layout utilities phải hỗ trợ cấu trúc đệ quy, không giả định bố cục phẳng.
4. Tích hợp tối thiểu Custom HTML, Menu, Category Article List, Article Detail bằng API/dữ liệu hiện có. Thêm module thiết yếu khác khi phù hợp.
5. Dựng một page thử nghiệm gồm header, menu, hai Category độc lập (tuyển sinh và hoạt động, dùng category có thật hoặc fixture dev), footer. Tạo page chi tiết và một trang chủ mẫu bằng cấu hình tương tự. Không tự thay website production.
6. Chạy build/typecheck và kiểm tra nhanh các tiêu chí bên dưới, sửa lỗi trọng yếu trong cùng một lượt. Không lập các quy trình kiểm thử nhiều vòng hoặc công việc ngoài phạm vi. Sau đó báo file đã sửa, thay đổi schema, lệnh chạy, cách thử, điểm còn thiếu và blocker nếu có. Không tuyên bố đã deploy nếu chưa deploy.
Mục tiêu người chủ dự án đặt ra: triển khai nhanh trong một ngày nếu điều kiện thực tế cho phép; không biến thành cam kết thời gian cứng, không hy sinh nguyên tắc nền tảng. Chỉ dừng hỏi nếu có xung đột dữ liệu/permission/route thực sự hoặc quyết định không thể đảo ngược.

## 10. Kiểm tra nghiệm thu tối thiểu (một lượt)
- Tạo page theo slug, thêm/move/delete dòng/ô/module; reload quản trị còn đúng cấu hình; thử copy layout và copy cả.
- Desktop/mobile dễ đọc, nội dung rộng không phá ô, màu riêng không lan sang ô khác, module dài hơn làm các dòng sau dịch xuống.
- Hai instance Category cùng component, ID ổn định; vào page không query vẫn ra hai danh mục đúng.
- Search m101, Next m101, Search m102; URL giữ các query cũ, không ghi đè lẫn nhau. Refresh và back/forward khôi phục.
- Theo dõi Network: query đổi không tải lại document; chỉ module cần dữ liệu mới phát request (không trùng do click/effect); các module khác giữ trạng thái. Query không hợp lệ không làm crash.
- Xác nhận tenant isolation, các route đang có không bị chiếm, HTML tùy chỉnh không thực thi script.
- Build/typecheck thành công; chưa phù hợp thì giữ ở môi trường phát triển, chưa publish/deploy.

## 11. Những điểm chưa xác minh
Đặc tả được xây dựng từ trao đổi, chưa đọc repository hiện tại; cấu trúc entity, routing, API và version thư viện thực tế cần Copilot rà nhanh. Các tên hàm/key, chiến lược cache, breakpoint, chi tiết giao diện admin và cách hỗ trợ route param động là đề xuất triển khai; điều bắt buộc là hành vi/ranh giới đã thống nhất ở trên. Không mặc định việc sao chép page/template đồng nghĩa kế thừa sống. Không cam kết hiệu năng trước khi đo.

## 12. Public Resolver Regression Guard (24/12/2026)

- `/page/:slug` và `/t/:tenantCode/page/:slug` dùng một resolver thống nhất.
- Resolver luôn ưu tiên Page Builder nếu tìm thấy bản published theo tenant + slug.
- Legacy PublicPage chỉ được query khi Page Builder trả `404`.
- Không fallback sang Legacy khi Page Builder gặp lỗi mạng, 5xx, 401/403 hoặc lỗi phân quyền.
- Không bọc Page Builder Runtime trong layout legacy (header/menu/footer legacy).
- Resolver phải có trạng thái rõ: `loading`, `page-builder-found`, `legacy-public-page-found`, `not-found`, `error`.
- Cần regression test cho các nhánh trên để tránh tái diễn lỗi “Page Builder có dữ liệu nhưng bị fallback sang PublicPage cũ”.

# COGI — PAGE BUILDER MODULE CONTRACT

**Version 1.0 · 22/12/2026 · Quy chuẩn kiến trúc đích**

Áp dụng cho COGI Multi-tenant (Strapi v5, React/Vite, PostgreSQL). Tài liệu đồng hành với `docs/COGI_Page_Builder_Spec_Prompt.md`. Đây là hợp đồng hành vi bắt buộc; các chữ ký TypeScript dưới đây là giao diện tham chiếu, không khẳng định repository đã có các hàm này. Copilot phải đối chiếu và hiện thực hóa contract bằng convention của repository, ghi lại tên API thực tế trước khi coi V1 hoàn thành.

## 1. Mục tiêu và phạm vi

Chủ dự án chỉ mô tả module cần làm; Copilot đọc contract, phát triển, đăng ký bằng code, kiểm thử. Sau build/deploy, người quản trị chọn module, gắp vào Cell, cấu hình, preview và publish. Không sửa Page Builder Core cho mỗi module thông thường.

V1 đủ cho Custom HTML, Menu, Image, Image Slider, Article List, Article Detail, Article Category, Resource List, Resource Category Tree và Resource Detail nếu cần. Không yêu cầu triển khai đồng loạt. Không triển khai module đào tạo, thi, khảo sát, học phí hay các nghiệp vụ khác theo tài liệu này.

## 2. Thuật ngữ và ranh giới

- Page → Row → Cell → tối đa một Module Instance. Page Builder quản lý layout bên ngoài; module quản lý nội dung bên trong.
- Module Type: mã nguồn tái sử dụng, định nghĩa schema, renderer, editor. Module Instance: một lần đặt type vào Page, có ID ổn định, cấu hình và binding riêng.
- Shared Content: dữ liệu dùng chung theo tenant, không phải Module Type hay instance dùng chung. V1 hỗ trợ HTML, Menu, Image Slider và Image, có draft/publish; Page công khai đọc bản published.
- Page Runtime: resolve tenant/page/instance, config, params, điều hướng và cập nhật trạng thái. Module tự gọi API nghiệp vụ, render và xử lý local state.
- Một tenant có thể có nhiều domain alias; route và chức năng tương đương. Không dùng hostname làm ranh giới quyền. `dhcd` và `hcct` là hai tenant khác nhau.
- Không tạo Header/Footer đặc biệt: dùng instance HTML/Menu hoặc module phù hợp. Không mặc định template là kế thừa sống.

## 3. Registry và đóng gói

Module Type đăng ký hoàn toàn bằng code. Không CRUD Module Type, không bảng database sao chép registry, không tải JS từ admin. Registry là nguồn chuẩn cho code, name, description, icon, group, version, schema, defaults, renderer, editor. Module cơ bản mặc định khả dụng mọi tenant; cấp module theo tenant là mở rộng sau, không triển khai hiện tại.

Mỗi module có một thư mục/package theo convention hiện hữu, gồm definition/schema, renderer, editor, service adapter nếu cần, tests và README ngắn. Registry có một điểm đăng ký hoặc discovery tĩnh; thêm module chỉ thay đổi package module và điểm đăng ký (nếu cần), không thêm switch/if theo type vào Core. Build phải phát hiện code trùng, definition thiếu hoặc default sai schema. Có thể lazy-load component theo cơ chế build tĩnh; không dynamic import từ URL hoặc tên file do người dùng cung cấp.

Giao diện tham chiếu (TypeScript mô tả, dùng JS/JSDoc nếu repo là JS):

```ts
interface ModuleDefinition<C, P> {
  code: string; // kebab-case, ổn định
  name: string;
  description: string;
  icon: string;
  group: string;
  version: string;
  contractVersion: 1;
  schemaVersion: number;
  configSchema: Schema<C>;
  parameterSchema: ParameterSchema<P>;
  defaultConfig: C;
  defaultParams: P;
  Renderer: Component<RuntimeProps<C, P>>;
  ConfigEditor: Component<EditorProps<C, P>>;
  migrateConfig?: (old: unknown, from: number) => unknown;
}
```

Schema là cơ chế validation chuẩn của dự án, không bắt buộc thêm thư viện. Metadata/schema dùng cho validation backend phải khả dụng phía server mà không import React. Dùng chung schema thuần dữ liệu hoặc cơ chế đồng bộ có kiểm thử; backend không tin validation frontend. Version module khác version contract và schema. Không đổi code type đã sử dụng; nâng schema tương thích hoặc migration có kiểm thử, không ghi đè dữ liệu cũ tự động khi render.

## 4. Instance và editor

Ví dụ dữ liệu lưu (tên trường minh họa):

```json
{
  "id": "m101",
  "type": "article-list",
  "schemaVersion": 1,
  "name": "Tin tuyển sinh",
  "config": {"pageSize": 10, "displayMode": "list", "showSearch": true},
  "bindings": {
    "categorySlug": {"source": "fixed", "value": "tuyen-sinh"},
    "q": {"source": "instanceQuery", "default": ""},
    "page": {"source": "instanceQuery", "default": 1}
  }
}
```

ID do Builder cấp, an toàn URL, duy nhất trong Page; di chuyển/chỉnh sửa giữ ID, thêm/copy cấp ID mới. Copy Page cấp ID mới và remap mọi binding/action target nội bộ theo bảng old→new; giữ tham chiếu Shared Content và FileAsset. Không tự copy dữ liệu nghiệp vụ. Copy layout-only không giữ instance hoặc action treo.

Config là tùy chọn thiết kế lưu cùng instance; params là đầu vào đã resolve khi chạy; local state là trạng thái UI tạm. Không lưu component/function/JS executable vào JSON. Schema xác định kiểu, required, default, enum/range/length, nguồn binding được phép và khả năng cập nhật. Không nhận key ngoài schema. Giá trị 0, false, empty string hợp lệ không bị thay bằng default do truthiness.

Editor nhận draft config, bindings, context tenant/page/instance, validation errors, callback thay đổi; không tự publish Page. Hỗ trợ editor riêng hoặc editor sinh từ schema. Chọn nguồn fixed/route/query theo schema; chọn target module qua danh sách instance hợp lệ. Preview dùng cùng Renderer với context preview, không làm thay đổi dữ liệu public. Validate khi lưu và publish; lỗi chỉ rõ instance/field. Không cho publish binding/action sai kiểu hoặc target không tồn tại. Không tự sửa dữ liệu legacy.

## 5. Runtime contract

```ts
interface RuntimeProps<C, P> {
  config: Readonly<C>;
  params: Readonly<P>;
  context: {
    tenantCode: string;
    pageSlug: string;
    instanceId: string;
    mode: 'public' | 'preview';
    route: PublicRouteContext;
  };
  updateParams: (patch: Partial<P>, options?: UpdateOptions) => void;
  resetParams: (keys?: (keyof P)[]) => void;
  emitAction: (action: string, payload: JsonObject) => void;
  navigate: (destination: PublicDestination) => void;
}
```

Các callback do Runtime bind theo instance; module không tự ghép namespace, không truy cập state instance khác, không tự sửa Page definition. Context chỉ cung cấp dữ liệu cần thiết, không chứa secret. Dùng service/client và URL builder chuẩn COGI; không bắt buộc bọc toàn bộ API nghiệp vụ thành API Page Builder.

Renderer nhận config đã validate, params đã resolve; tự fetch theo dependency thực, quản lý loading/error/empty/retry/local state, cleanup khi unmount. Error boundary ở cấp instance: lỗi một module không làm sập Page. Unknown type hoặc schema không hỗ trợ: preview báo lỗi rõ, public hiển thị fallback an toàn; không thực thi code tùy ý. Không tự thêm khung/padding/tiêu đề nếu không được cấu hình.

## 6. Parameter schema và binding

Mỗi param khai báo type, default/required, constraints, allowedSources, writable và URL persistence. Nguồn V1:

| Nguồn | Ý nghĩa |
|---|---|
| fixed | Giá trị cố định của instance, không bị query ghi đè |
| route | Tham số route đã khai báo trong router |
| pageQuery | Query công khai dùng chung, opt-in theo tên allowlist |
| instanceQuery | Query riêng của instance, do Runtime quản lý |

Mỗi param chọn một nguồn rõ ràng; default module → default instance → giá trị hợp lệ từ nguồn đã chọn. Không fallback sang nguồn khác ngoài khai báo. Query thiếu/sai kiểu dùng default hợp lệ; thiếu required không có default báo lỗi cấu hình hoặc trạng thái thiếu đầu vào. Validate string length, enum, số nguyên/range, slug; không dùng eval hoặc expression tùy ý. pageQuery/route chỉ đọc qua updateParams; muốn đổi phải dùng navigation/action đã cấu hình. Fixed không writable. Params không được dùng để cấp quyền hoặc quyết định tenant. Local state không phải binding source V1.

Ví dụ Article List: categorySlug fixed hoặc route hoặc instanceQuery; q string tối đa 200 ký tự, page integer >=1 có giới hạn phù hợp API, pageSize config giới hạn backend; sort enum allowlist. Article Detail: articleSlug required từ fixed/route/pageQuery/instanceQuery theo khai báo. Resource List tương tự với resourceCategorySlug. Không nhầm pageSlug với categorySlug/articleSlug.

## 7. URL và cập nhật độc lập

Route nền `/page/:slug`, tích hợp `/t/:tenantCode` theo router hiện tại; route động/canonical cho bài viết và tài nguyên cần đối chiếu codebase, không tự chiếm route legacy. Namespace minh họa `m101_q`, `m101_page`; quy ước ID/key không nhập nhằng, encode bằng URLSearchParams. Không ghi default vào URL khi mở Page. Reset xóa key để trở về default; giữ query không liên quan và hash. Không ghi token, thông tin riêng tư hay config vào URL.

`updateParams({q: keyword, page: 1})` validate toàn bộ patch rồi merge nguyên tử với URL mới nhất, chỉ sửa param writable của instance. Không mất cập nhật đồng thời. Không điều hướng nếu giá trị chuẩn hóa không đổi. Push history cho thao tác xác nhận; replace cho trạng thái tạm phù hợp. Refresh, chia sẻ URL, Back/Forward phục hồi trạng thái. Không dùng window.location reload hoặc form submit native cho tương tác nội bộ.

Ví dụ `/page/xyz?m101_q=nam-hoc&m102_page=2`: m101 và m102 cùng Article List nhưng độc lập. Đổi m101_q chỉ fetch dữ liệu m101, không fetch lại Page definition hoặc m102. React rerender không đồng nghĩa API refetch. Giữ key instance ổn định trong cùng Page; đổi tenant/page mới thì tách scope và hủy request cũ. Search reset page=1 trong cùng patch. Debounce input nếu cần; không vừa fetch onClick vừa fetch effect.

## 8. Tương tác liên module và điều hướng

V1 bổ sung action binding khai báo để Category Tree, Menu hoặc Search điều khiển List mà không biết cấu trúc Page. Module khai báo action output và schema payload; người thiết kế chọn hành vi/target trong editor. Runtime validate và thực thi. Không hardcode ID target trong source module.

Hai hành vi tối thiểu:
- UPDATE_PARAMS: target instance cùng Page, ánh xạ payload field sang param writable tương thích, có thể gán hằng số reset page=1.
- NAVIGATE: route/page đích đã cấu hình, ánh xạ payload vào route/query được phép, dùng router/URL builder. Liên kết ngoài dùng URL scheme an toàn, không dùng làm internal redirect tùy ý.

Ví dụ cấu hình action (minh họa):

```json
{
  "event": "categorySelected",
  "kind": "UPDATE_PARAMS",
  "targetInstanceId": "m102",
  "mapping": {
    "categorySlug": {"fromPayload": "slug"},
    "page": {"constant": 1}
  }
}
```

`emitAction('categorySelected', {slug: 'dao-tao'})` khiến Runtime cập nhật m102_categorySlug và reset m102_page trong một lần navigation. Target phải khai báo categorySlug writable instanceQuery. Không ghi đè fixed binding. Module nguồn không gọi API thay target. Nếu nhiều target được cấu hình, merge một transaction; reject cấu hình xung đột. Không tự emit action khi nhận params mới; tránh vòng lặp. Không cần event bus tổng quát hoặc workflow engine. Khi không cấu hình action, module dùng hành vi mặc định đã công bố (ví dụ link hợp lệ) hoặc không phát sinh điều hướng; editor phải làm rõ.

Article List phát articleSelected với articleSlug; có thể navigate Page chi tiết hoặc cập nhật Article Detail cùng Page. Resource Category Tree phát categorySelected với resourceCategorySlug; Resource List nhận tham số tương ứng. Khi nhấn tài nguyên, mở file/link hợp lệ hoặc điều hướng detail nếu được cấu hình. Trạng thái active của cây có thể đọc cùng pageQuery được khai báo; không đọc state riêng của List. Nếu cần đồng bộ active qua action, cấu hình update cho cả hai instance trong một transaction. Đây là cơ chế khai báo, không phải liên kết cứng giữa hai loại module.

## 9. Dữ liệu, Shared Content và Storage

Tận dụng API Article/Category/Resource và Tenant Storage/FileAsset hiện hữu. Không nhân bản entity nghiệp vụ. Public API chỉ trả dữ liệu công khai đã publish, tenant scope xác định server-side, pagination/filter/sort allowlist, giới hạn kích thước request. Preview yêu cầu quyền hiện hành; không dùng preview để mở quyền public. Không mặc định thêm data scope theo người dùng nếu nghiệp vụ không yêu cầu; tenant isolation luôn bắt buộc.

HTML/Menu hỗ trợ INLINE hoặc SHARED. Shared Content có ID ổn định, tenant, type, code duy nhất trong tenant, tên, nội dung và vòng đời publish. Editor chọn đúng type/tenant; public resolve bản published; draft không rò rỉ. Publish cập nhật mọi Page tham chiếu và invalidate cache phù hợp. Không xóa khi còn tham chiếu (kể cả draft/template nếu có); kiểm tra backend. Thiếu reference: fallback an toàn và cảnh báo preview. Không tự chuyển đổi Tenant Config cũ. Image/Slider dùng FileAsset hoặc URL hợp lệ; không xây upload song song, không mở public bucket. Public media dùng cơ chế FileAsset công khai hiện có; private vẫn cần quyền. Không lộ S3 credentials hoặc signed URL riêng tư vào config. Giữ tương thích media legacy.

## 10. Layout, accessibility và an toàn

Core quản lý Row/Cell style, responsive và giới hạn biên; module thích ứng chiều rộng Cell, không mặc định theo viewport. min-width:0, media co vừa khung, nội dung dài wrap/scroll phù hợp. Chiều cao tự thích ứng; reflow không gây refetch. Không dùng CSS global làm ảnh hưởng module khác; HTML sanitize và CSS scope thực sự (kể cả style tags, selector, URL, position/overflow nguy hiểm). Không chạy script/event handler tùy ý, chặn javascript URL và XSS. Preview cùng chính sách. Không fetch URL tùy ý phía server; nếu cần import phải dùng dịch vụ SSRF-safe hiện hữu. Link ngoài mở tab mới có rel phù hợp. Menu/Slider có keyboard, focus, alt, aria; autoplay tôn trọng reduced motion và cleanup timer. Không ghi dữ liệu nhạy cảm vào URL/log/cache.

## 11. Hiệu năng và lifecycle

Cache Page theo tenant/page/version/mode; query data theo tenant + endpoint + params chuẩn hóa + scope quyền khi cần. Không dùng toàn bộ URL hoặc context object làm dependency fetch. Dedupe request giống nhau nếu client hiện có hỗ trợ; hủy hoặc bỏ response cũ khi params đổi; không hiển thị kết quả tenant cũ. Parallel fetch module độc lập, lazy media phù hợp, skeleton tránh layout shift. Publish/invalidation rõ ràng; không cache draft như public. Không bắt buộc xây cache framework mới. Đo Network và hành vi thực tế trước khi kết luận hiệu năng.

## 12. Hồ sơ module tham chiếu V1

| Type | Config tiêu biểu | Params / action |
|---|---|---|
| custom-html | INLINE/SHARED, HTML/CSS an toàn | Không bắt buộc params |
| menu | INLINE/SHARED, đa cấp, ngang/dọc, sticky, màu, responsive, tài khoản tùy chọn | Active route; navigate hoặc action cấu hình |
| image | FileAsset/URL, alt, link, fit, kích thước | Không bắt buộc params |
| image-slider | Danh sách ảnh có thứ tự, link, caption, autoplay, interval, loop, controls | Slide hiện tại local state; không ghi URL mặc định |
| article-list | pageSize, list/grid, ảnh, ngày, tìm kiếm/phân trang | categorySlug, q, page, sort; articleSelected |
| article-detail | Tùy chọn metadata/cover/body | articleSlug; loading/404 an toàn |
| article-category | Cây danh mục, root, độ sâu | categorySlug nếu cần active; categorySelected |
| resource-list | pageSize, list/table, loại tài nguyên, search/pagination | resourceCategorySlug, q, page, sort; resourceSelected |
| resource-category-tree | root, độ sâu, hiển thị cây cha con | resourceCategorySlug nếu cần active; categorySelected |
| resource-detail (tùy nhu cầu) | Metadata, link/file | resourceSlug hoặc ID công khai theo API hiện hữu |

Resource là dữ liệu của module nghiệp vụ tài nguyên hiện có/đang xây dựng; danh mục cha con, tài nguyên link hoặc file. Quản trị danh mục và tài nguyên trong cùng chức năng nghiệp vụ, không đưa CRUD này vào Page Builder. Module trình diễn chỉ chọn nguồn và hiển thị. Không ép mọi tài nguyên có trang detail nếu link/file trực tiếp đã đủ.

## 13. Ví dụ quy trình phát triển module

Yêu cầu: “Phát triển Resource List, chọn danh mục, hiển thị tên tài liệu, ngày, link tải, tìm kiếm và phân trang.”

Copilot đọc contract → khảo sát API Resource → tạo definition/schema/defaults → editor chọn danh mục và binding → renderer gọi public API với params đã resolve → khai báo resourceSelected nếu cần → đăng ký registry → test → build. Không sửa Core để thêm Resource List. Nếu API chưa có, bổ sung ở domain Resource theo quyền hiện hữu, không tạo kho tài nguyên khác.

Ví dụ renderer logic (pseudocode, không phải API đã tồn tại):

```ts
function ResourceList({config, params, context, updateParams, emitAction}) {
  // usePublicResources là adapter của module, dùng API hiện có.
  const result = usePublicResources({tenant: context.tenantCode,
    category: params.resourceCategorySlug, q: params.q,
    page: params.page, pageSize: config.pageSize});
  // render loading/error/empty/data; search submit:
  // updateParams({q: keyword, page: 1});
  // next page: updateParams({page: params.page + 1});
  // select: emitAction('resourceSelected', {slug: item.slug});
}
```

Module tĩnh chỉ cần schema config, defaults, editor, renderer, registry; không ép tạo API, params hoặc action rỗng phức tạp. Module động có adapter, query key, validation và test tương tác. Cả hai dùng cùng contract.

## 14. Definition of Done — kiểm thử bắt buộc

- Module mới tự xuất hiện trong picker sau đăng ký/build; không thêm nhánh type vào Core; editor/preview/publish hoạt động.
- Schema/default hợp lệ; input sai bị từ chối backend; fixed param không bị URL override; unknown type không crash Page.
- Hai instance cùng type, config khác nhau, ID ổn định; search/pagination độc lập; refresh/back/forward khôi phục; không reload document hoặc refetch Page khi query đổi.
- Action Category Tree → List đúng target, reset page; target sai/type sai bị chặn; copy Page remap target; không vòng lặp.
- Article List → Detail navigation đúng slug; Resource List mở link/file đúng quyền; category cha con hoạt động với API hiện có.
- Shared HTML/Menu dùng chung hai Page; publish cập nhật cả hai, draft không lộ; INLINE không đổi; không xóa reference đang dùng.
- Tenant isolation cho Page, API, Shared Content, FileAsset; thử request trái tenant; domain alias không đổi quyền.
- HTML XSS/CSS isolation; desktop/mobile, keyboard, loading/error/empty; Slider cleanup; request cũ không ghi đè dữ liệu mới.
- Build/typecheck/test theo stack hiện có; kiểm tra regression route/site cũ. Ghi rõ test đã chạy và chưa chạy; không tuyên bố pass nếu chưa kiểm chứng.

## 15. Quản lý thay đổi contract

V1 là baseline hành vi. Thêm module không tự ý thay đổi contract. Mở rộng tương thích có thể bổ sung optional field/default; breaking change cần version mới, migration và phê duyệt. Không âm thầm đổi ID, query namespace, route, semantics binding hay quyền. Nếu thiếu capability chung, báo rõ use case, phương án nhỏ nhất và ảnh hưởng; không hack riêng trong Core. Ghi README module và cập nhật contract với API thực tế, ví dụ chạy được, vị trí registry, lệnh test.

## 16. Chỉ thị Copilot áp dụng V1

Đọc tài liệu này cùng Page Builder Spec và các chỉ thị Basic Modules đã thống nhất. Khảo sát implementation hiện tại, lập mapping contract → file/API thực tế, bổ sung phần còn thiếu ở mức tối thiểu. Không tạo Engine thứ hai. Ưu tiên hoàn thiện 4 Basic Modules; Article/Resource chỉ dùng module hiện có hoặc fixture dev để kiểm chứng contract, chưa tự mở rộng nghiệp vụ. Nếu Article/Resource chưa có, có thể dùng mock adapter trong test, không đưa mock lên production. Chuẩn hóa tài liệu này tại `docs/PAGE_BUILDER_MODULE_CONTRACT.md` và bổ sung quy tắc đọc contract vào hướng dẫn Copilot hiện có. Báo cáo mapping, thay đổi, kiểm thử, blocker, cách phát triển module mới. Không deploy production, không migrate legacy tự động.

## 17. Quyết định bổ sung và giới hạn xác minh

Action binding liên module, remap target khi copy, phân biệt schemaVersion/contractVersion, validation server và error boundary là chi tiết kỹ thuật được bổ sung để đáp ứng các use case đã trao đổi. Tên field, chữ ký hàm, query separator và tên type là quy ước tham chiếu; cần xác nhận với repository. Chưa kiểm tra code hoặc chạy test thực tế. Không coi tài liệu là bằng chứng Engine đã hỗ trợ V1. Nếu implementation xung đột với đặc tả đã duyệt, báo chủ dự án trước khi thay đổi hành vi quan trọng.

## 18. Cập nhật implementation thực tế trong repository

Phiên bản này đã được đối chiếu với source code hiện tại; mapping thực tế:

- Registry metadata: `cogi-framework/src/modules/page-builder/moduleRegistry.js`
- Runtime renderer: `cogi-framework/src/modules/page-builder/PageBuilderRuntime.jsx`
- Public page resolver: `cogi-framework/src/modules/page-builder/PublicPageRouteResolver.jsx`
- Namespace resolver và merge callback: `cogi-framework/src/modules/page-builder/pageBuilderRuntimeState.js`
- Frontend Page Builder service: `cogi-framework/src/modules/page-builder/pageBuilderService.js`
- Page Builder management UI: `cogi-framework/src/modules/page-builder/PageBuilderManagementPage.jsx`
- Shared Content client: `cogi-framework/src/modules/page-builder/sharedContentService.js`
- Registry module hiện có: `custom-html`, `menu`, `category-article-list`, `article-detail`, `resource-list`, `image`, `image-slider`
- Public runtime route: `/page/:slug`; tenant route: `/t/:tenantCode/page/:slug`
- Backend Page Builder: `cogi-admin/src/api/page-builder-page/*`
- Backend Shared Content: `cogi-admin/src/api/shared-content/*`
- Shared Content public API: `GET /public/shared-content/:type/:code`
- Shared Content management API: `/shared-content`
- Shared Content management UI: `cogi-framework/src/modules/page-builder/SharedContentManagementPage.jsx` tại route `/page-builder/shared-content`

### Public page resolver contract (regression guard)

- Áp dụng cho cả `/page/:slug` và `/t/:tenantCode/page/:slug`.
- Resolver phải chạy theo lifecycle rõ ràng: `loading` → `page-builder-found | legacy-public-page-found | not-found | error`.
- Luồng phân giải bắt buộc:
  1. Resolve tenant context.
  2. Query Page Builder page published theo tenant + slug.
  3. Nếu có, render Page Builder Runtime ngay.
  4. Chỉ khi Page Builder trả `404 not found` mới được query Legacy PublicPage.
  5. Nếu Legacy có dữ liệu thì render Legacy runtime.
  6. Nếu cả hai đều không có thì `not-found`.
- Không fallback sang Legacy khi Page Builder gặp lỗi mạng, 5xx, 401/403 hoặc lỗi phân quyền.
- Không để module con trong Page Builder điều khiển fallback.
- Khi render Page Builder phải dùng layout `bare` (không áp header/menu/footer legacy); khi render Legacy giữ nguyên hành vi legacy.
- Nếu bản ghi Page Builder có `status=published` thì được coi là nguồn public hợp lệ, kể cả dữ liệu cũ thiếu `publishedAt`.

### Interface thực tế

Registry entry thực tế vẫn tuân theo shape:

```js
{
  name,
  description,
  icon,
  group,
  version,
  contractVersion: 1,
  schemaVersion: 1,
  configSchema,
  parameterSchema,
  defaults,
  Renderer,
  Component,
  outputs,
}
```

`RuntimeProps` thực tế được truyền bởi [PageBuilderRuntime.jsx](../../../cogi-framework/src/modules/page-builder/PageBuilderRuntime.jsx):

```js
{
  config,
  params,
  instanceId,
  tenantContext,
  updateParams,
  resetParams,
  emitAction,
  navigate,
}
```

Hàm namespace thực tế:

- `resolveInstanceParams(...)`
- `mergeInstanceSearchParams(...)`

Hai hàm này nằm trong [pageBuilderRuntimeState.js](../../../cogi-framework/src/modules/page-builder/pageBuilderRuntimeState.js).

### Action binding thực tế

Runtime hỗ trợ `UPDATE_PARAMS` và `NAVIGATE` trong `emitAction`. Backend validate target instance, tham số writable và destination URL tại `validatePageLayoutActions()` trong [Page Builder service](../../../cogi-admin/src/api/page-builder-page/services/page-builder-page.ts).

Ví dụ:

```json
{
  "event": "categorySelected",
  "kind": "UPDATE_PARAMS",
  "targetInstanceId": "m102",
  "mapping": {
    "categorySlug": { "fromPayload": "slug" },
    "page": { "constant": 1 }
  }
}
```

Copy Page sử dụng bảng old instance ID → new instance ID và remap `targetInstanceId`; layout-only copy xóa module/config/action cũ.

### Shared Content thực tế

Shared Content hỗ trợ `html`, `menu`, `image-slider`, `image`, tenant scoped, code unique trong tenant, status `draft|published`, không public route lấy draft.

Chi tiết triển khai module V1:
- `menu`: `docs/modules/page_builder/PAGE_BUILDER_MENU_MODULE_V1.md`
- `image`: `docs/modules/page_builder/PAGE_BUILDER_IMAGE_MODULE_V1.md`
- `image-slider`: `docs/modules/page_builder/PAGE_BUILDER_IMAGE_SLIDER_MODULE_V1.md`
- media reference chuẩn hóa: `docs/modules/page_builder/PAGE_BUILDER_MEDIA_REFERENCE_CONVENTION.md`
- layout configuration V1: `docs/modules/page_builder/PAGE_BUILDER_LAYOUT_CONFIGURATION_V1.md`
- nested layout V1: `docs/modules/page_builder/PAGE_BUILDER_NESTED_LAYOUT_V1.md`
- visual editor V1: `docs/modules/page_builder/PAGE_BUILDER_VISUAL_EDITOR_V1.md`

## Nested layout note (V1)
- Module có thể nằm ở bất kỳ cấp lồng nhau nào trong layout tree.
- Mọi lookup theo `instanceId` (action target, usage, validation) phải duyệt toàn bộ cây, không giả định cấu trúc phẳng.

Module `custom-html` nhận:

```json
{ "source": "shared", "sharedCode": "site-header" }
```

Module `menu` nhận tương tự:

```json
{ "source": "shared", "sharedCode": "main-menu" }

Module `image-slider` và `image` cũng hỗ trợ chế độ `source=shared`:

```json
{ "source": "shared", "sharedCode": "homepage-hero-slider" }
```

```json
{ "source": "shared", "sharedCode": "homepage-cover-image" }
```
```

Custom HTML được sanitizer bỏ script/style/iframe/object/embed/link/meta/base và bỏ attribute bắt đầu bằng `on` hoặc URL `javascript:`.

### Quy trình thêm module mới

1. Tạo package trong `cogi-framework/src/modules/page-builder/modules/<module-code>/` nếu cần tách.
2. Khai báo `ModuleDefinition` với code ổn định, contractVersion, schemaVersion, configSchema, parameterSchema, defaults, Renderer và ConfigEditor.
3. Đăng ký entry trong `moduleRegistry`.
4. Không thêm switch theo module type vào PageBuilder Core.
5. Mô tả API adapter, namespace params và action outputs.
6. Viết test runtime/registry; chạy frontend và backend build.
7. Cập nhật tài liệu contract tại `docs/modules/page_builder/PAGE_BUILDER_MODULE_CONTRACT.md`.

## 19. Module Catalog cấp hệ thống

Danh mục module phục vụ quản trị hệ thống COGI, không tạo hoặc lưu Module Type/Module Instance.

- Registry server-safe: `cogi-admin/src/api/platform/services/page-builder-module-catalog.ts`
- Registry frontend: `cogi-framework/src/modules/page-builder/moduleRegistry.js`
- API read-only platform:
  - `GET /platform/page-builder/modules`
  - `GET /platform/page-builder/modules/:code`
- UI platform: `/platform/page-builder/modules`
- Quyền truy cập: middleware `global::is-platform-admin`

Catalog trả metadata:

- code, name, description, icon, group
- version, contractVersion, schemaVersion
- configSchema, parameterSchema, defaultConfig

Thống kê lấy một lần layout của Page Builder hiện có, không tải layout đầy đủ sang frontend:

- tenantCount
- pageCount
- instanceCount
- draftPageCount
- publishedPageCount
- templateCount
- archivedPageCount

Chi tiết trả danh sách tenant/page/instance để điều hướng đến trang quản trị Page có quyền. Draft, Published và Template được phân biệt; trùng `documentId` không được đếm thành nhiều Page độc lập.

Catalog là read-only. Không CRUD Module Type, không cấp/revoke tenant availability trong V1.

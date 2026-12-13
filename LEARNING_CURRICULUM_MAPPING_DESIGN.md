# Learning Curriculum Mapping Design - Giai đoạn 1

## Phạm vi

Tài liệu này thiết kế giai đoạn 1: liên kết Learning Object với Structured Node.

Tài liệu không tạo hoặc thay đổi:

- source code;
- Strapi content-type hoặc schema;
- database;
- migration;
- dữ liệu hiện hữu;
- service hoặc giao diện chạy thực tế.

Giai đoạn này không triển khai:

- cross-tenant licensing;
- Learning Evidence hoặc Criterion Attainment;
- kết luận đạt tiêu chí tự động;
- thay đổi Knowledge Node;
- thay đổi Structured Tree;
- thay đổi logic Assessment, Assignment, Game hoặc Learning Path.

## 1. Kiến trúc tổng thể

Giai đoạn 1 bổ sung một thực thể liên kết riêng giữa Learning Object thuộc tenant và Structured Node thuộc cây chương trình dùng chung.

Quan hệ mục tiêu:

```text
Tenant
  ├─ owns Learning Object
  └─ owns Learning Object Structured Node Link

Learning Object
  └─ 1-n Learning Object Structured Node Link

Structured Node
  └─ 1-n Learning Object Structured Node Link

Structured Tree
  └─ 1-n Structured Node
```

Nguyên tắc:

- Knowledge Node và Structured Node tồn tại song song.
- Learning Object không thay đổi quan hệ Knowledge Node.
- Structured Tree không nhận tenant và không bị tenant ghi đè.
- Tenant sở hữu Learning Object và bản ghi link.
- Tenant được phép tham chiếu node từ cây nền tảng nếu API cho phép.
- Một node có thể liên kết với nhiều Learning Objects.
- Một Learning Object có thể liên kết với nhiều node.
- Một cặp Learning Object-node được tạo thành một bản ghi cho mỗi purpose.
- Cho phép liên kết nhiều cấp node: section, grade, domain, strand, topic, content, requirement và các node type tương lai.
- Phân biệt trạng thái node `draft`, `active`, `archived` thay vì giả định mọi node đều publish.
- Gỡ hoặc archive liên kết không sửa cây chương trình.
- Cross-tenant licensing chưa được triển khai.

## 2. Cơ sở code hiện có

### Learning Object

- Learning Object tenant-scoped, draft/publish và lifecycle: `cogi-admin/src/api/learning-object/content-types/learning-object/schema.json`
- Tenant ownership: trường `tenant` là relation many-to-one bắt buộc.
- Quan hệ Knowledge Node: trường `knowledgeNodes` là many-to-many.
- Content Block, Question, Formula, Visual Asset là các quan hệ hỗ trợ.
- Student progress là quan hệ riêng, không phải nội dung tài nguyên: `cogi-admin/src/api/student-learning-object-progress/content-types/student-learning-object-progress/schema.json`.
- CRUD của Learning Object dùng `mergeTenantWhere` và kiểm tra tenant: `cogi-admin/src/api/learning-management/services/learning-management.ts`, hàm `findLearningObjectOrThrow`, `listLearningObjects`, `createLearningObject`, `updateLearningObject`.
- Helper kiểm tra entity thuộc tenant: `ensureEntityInTenant` và `ensureEntityListInTenant` trong `learning-management.ts:1298`.

### Structured Node

- Structured Tree không có tenant: `cogi-admin/src/api/structured-tree/content-types/structured-tree/schema.json`.
- Structured Node không có tenant: `cogi-admin/src/api/structured-node/content-types/structured-node/schema.json`.
- Structured Node có `requirement`, `criterion`, parent/children, node type và status.
- Quản trị cây và node nằm dưới `/platform/*` và middleware `global::is-platform-admin`: `cogi-admin/src/api/structured-tree/routes/structured-tree.ts`, `cogi-admin/src/api/structured-node/routes/structured-node.ts`.
- API hiện có hỗ trợ hierarchy, requirements và criteria: `structured-node.controllers.ts:308`, `422`, `452`.
- Xóa node hiện là archive node: `structured-node.ts:298`.
- Trình duyệt cây frontend hiện có ở `cogi-framework/src/platform/pages/PlatformStructuredTreeManager.jsx` và các API tương ứng trong `cogi-framework/src/platform/services/platformApi.js:399-492`.

### Tenant và phân quyền

- `mergeTenantWhere` tạo điều kiện `tenant.id = tenantId`: `cogi-admin/src/utils/tenant-scope.ts`.
- `resolveCurrentTenantId` lấy tenant từ `ctx.state`: `tenant-scope.ts`.
- `whereByParam` hỗ trợ cả numeric `id` và Strapi v5 `documentId`: `tenant-scope.ts`.
- Learning routes dùng feature policy `learning.learning-object.manage`: `cogi-admin/src/api/learning-management/routes/learning-management.ts`.
- Feature key hiện có: `cogi-admin/scripts/module-definitions/learning.js:12-16` và `cogi-framework/src/modules/learning-management/config/learningManagementFeatures.js:8-14`.
- Giao diện Learning Object hiện có modal sửa học liệu và vùng Knowledge Nodes: `cogi-framework/src/modules/learning-management/pages/LearningObjectManagementPage.jsx:339-341`, `1124-1130`.

## 3. Sơ đồ quan hệ dữ liệu

### Quan hệ hiện hữu giữ nguyên

```text
Learning Object <many-to-many> Knowledge Node
Learning Object <many-to-many> Question
Learning Object <many-to-many> Skill
Learning Object <many-to-many> Formula
Learning Object <many-to-many> Visual Asset
Learning Object <one-to-many> Content Block
Learning Object <one-to-many> Student Learning Object Progress
Learning Object <one-to-many> Learning Path Item
```

### Quan hệ giai đoạn 1

```text
LearningObject(id/documentId) (tenant-owned)
            |
            | 1
            |
LearningObjectStructuredNodeLink
  - tenant
  - learningObject
  - structuredNode
  - purpose
  - status
  - metadata
            |
            | many
            |
StructuredNode(id/documentId) (platform-owned)
            |
StructuredTree
```

Không tạo relation trực tiếp đảo chiều trên Learning Object hoặc Structured Node trong giai đoạn 1. Join content-type biểu diễn thuộc tính purpose, status và metadata tốt hơn many-to-many thuần.

## 4. Đề xuất content-type: `learning-object-structured-node-link`

Tên kỹ thuật đề xuất:

- singularName: `learning-object-structured-node-link`
- pluralName: `learning-object-structured-node-links`
- collectionName: `learning_object_structured_node_links`

### Trường đề xuất

| Trường | Kiểu | Bắt buộc | Mục đích |
|---|---|---:|---|
| `tenant` | manyToOne → Tenant | Có | Tenant sở hữu bản ghi link |
| `learningObject` | manyToOne → Learning Object | Có | Học liệu được liên kết |
| `structuredNode` | manyToOne → Structured Node | Có | Node chương trình được tham chiếu |
| `purpose` | enumeration | Có | `learn`, `practice`, `assess` |
| `status` | enumeration | Có | `active`, `archived`; mặc định `active` |
| `metadata` | json | Không | Ghi chú/scope/version dữ liệu phụ |
| `createdBy` | manyToOne → users-permissions.user | Không | Theo dõi người tạo |
| `updatedBy` | manyToOne → users-permissions.user | Không | Theo dõi người sửa |
| `activatedAt` | datetime | Không | Thời điểm active gần nhất |
| `archivedAt` | datetime | Không | Thời điểm archive gần nhất |
| `reactivatedAt` | datetime | Không | Thời điểm tái kích hoạt gần nhất |
| `audit` | json | Không | Nhật ký có timestamp, actor, action và lý do |

### Khuyến nghị purpose

Dùng một purpose cho mỗi bản ghi:

- `learn`
- `practice`
- `assess`

Ví dụ: một Learning Object liên kết với ba node và cả hai purpose learn/practice được biểu diễn thành tối đa:

```text
(learningObject A, node N1, learn)
(learningObject A, node N1, practice)
(learningObject A, node N2, learn)
(learningObject A, node N3, practice)
```

Cách này:

- chống trùng tự nhiên;
- cho phép truy vấn theo từng purpose;
- giữ schema đơn giản;
- không cần biểu diễn một danh sách purpose trong JSON.

Không dùng JSON `purposes` làm trường chính nếu không có enum purpose và truy vấn/tồn kho thống nhất.

### Trạng thái

Không xóa vật lý khi gỡ liên kết trong luồng quản trị. Dùng `status = archived`.

Lý do:

- giữ lịch sử thay đổi;
- tránh mất quan hệ nếu có audit hoặc phục hồi;
- Structured Node thay đổi hoặc archive không làm mất bản ghi link;
- tài liệu tương lai có thể nối sang evidence mà không mất provenance.

Xóa vật lý chỉ nên được xem xét sau quyết định retention và archive retention policy.

Khi gắn lại một bản ghi đã `archived`:

- tìm bản ghi theo `(tenant, learningObject, structuredNode, purpose)`;
- không tạo bản ghi mới;
- cập nhật `status = active`;
- lưu `reactivatedAt`;
- cập nhật `updatedBy`;
- append một audit event `{action:"reactivate", actorId, occurredAt, reason?}`;
- không reset `createdAt`;
- không ghi đè lịch sử archive trước đó.

Bản ghi `active` gắn lại:

- trả về bản ghi hiện có;
- không tạo audit reactivate;
- có thể append `acknowledged` hoặc `metadata` nếu nội dung thay đổi.

### Unique constraint

Trong implementation, cần ràng buộc uniqueness cho tổ hợp:

```text
(tenant, learningObject, structuredNode, purpose)
```

Các câu tạo/upsert phải kiểm tra trước để tránh race condition. DB unique index cuối cùng là yêu cầu bắt buộc để ràng buộc được áp dụng đồng thời ở tenant và purpose. Tài liệu chỉ thiết kế; chưa tạo migration.

`tenant` trong unique key là cần thiết để phòng trường hợp một liên kết tương lai được phép có owner hoặc context khác. Ở giai đoạn 1 nó cũng là defense-in-depth tenant isolation.

Thiết kế transaction attach batch:

1. Resolve tenant và Learning Object trước transaction.
2. Kiểm tra tối đa danh sách node/purpose đầu vào và loại bỏ key trùng trong payload.
3. Mở transaction Strapi/Knex database.
4. Lock hoặc re-read các link hiện có theo tổ hợp unique trong transaction.
5. Với từng key `(tenantId, learningObjectId, structuredNodeId, purpose)`:
   - nếu chưa có: create `active`;
   - nếu đang `active`: giữ nguyên;
   - nếu đang `archived`: cập nhật `active`, `reactivatedAt`, `updatedBy`, và audit.
6. Resolve lại status node trong transaction; nếu node trở thành `archived` thì rollback mục đó hoặc rollback toàn batch theo policy.
7. Commit; bất kỳ DB constraint, tenant mismatch hoặc validation lỗi gây toàn bộ batch rollback.

Policy đề xuất cho attach batch:

- atomic all-or-nothing;
- lỗi duplicate do race/unique phải được xử lý bằng re-read rồi reactivate hoặc acknowledge, không tạo bản ghi thứ hai;
- batch response ghi rõ `created`, `reactivated`, `unchanged`, `rejected`;
- lỗi dữ liệu không được trả dưới dạng success-shaped partial response.

Khi hạ tầng chưa hỗ trợ transaction across entity service, implementation phải dùng transaction database hiện có của Strapi/Knex cho các thao tác link.

### Quan hệ với documentId

Strapi v5 sử dụng cả numeric `id` và `documentId`.

Quy ước đề xuất:

- API request dùng `documentId` ưu tiên cho entities công khai.
- Backend resolve cả `id` và `documentId`, theo mẫu `whereByParam` hiện có.
- DB relation lưu bản ghi numeric/inbound relation theo cơ chế Strapi.
- Không dùng `documentId` làm tenant uniqueness hoặc structured-node foreign key trực tiếp.
- Response trả cả `id`, `documentId` và object con đã populate để frontend/caller không phụ thuộc một định danh duy nhất.

Tài liệu tham chiếu:

- `cogi-admin/src/utils/tenant-scope.ts:whereByParam`
- `findEntityByRef`
- các API Learning Object hiện dùng `documentId` trong populate và relation normalization.

### Phân biệt định danh nội bộ và định danh di chuyển dữ liệu

Trong database:

- relation link dùng Strapi numeric relation đến `Learning Object` và `Structured Node`;
- numeric `id` là identity nhanh trong transaction, join và query;
- `documentId` chỉ dùng cho API/public reference và resolution liên môi trường nếu ổn định;
- không dùng `documentId` làm unique database key vì nó không thay thế foreign key relational.

Trong export/import:

- dùng `(treeCode, keyCode)` làm composite stable key cho Structured Node;
- dùng `Learning Object code` hoặc `documentId` snapshot theo policy nghiệp vụ; không dùng numeric `id` nội bộ;
- không export numeric `id` node làm cross-environment identity mặc định;
- response API có thể trả cả `id`, `documentId`, `treeCode`, `keyCode`, nhưng cột join lưu numeric relation.

`treeCode + keyCode` đã phù hợp export/import hiện có:

- Structured Tree có `treeCode` unique;
- Structured Node có composite `(tree, keyCode)` và keyCode immutable;
- export hiện có xuất `treeCode`, `nodeTypeCode`, `keyCode`, `parentKeyCode`:
  `cogi-admin/src/api/structured-tree/services/structured-tree-export.js:132-175`.

## 5. Quy tắc tenant và Structured Node

### Kiểm tra Learning Object

Khi attach/detach/list:

1. Resolve tenant hiện tại bằng `resolveCurrentTenantId(ctx)`.
2. Resolve Learning Object bằng `id` hoặc `documentId`.
3. Query bằng `mergeTenantWhere({id/documentId}, tenantId)`.
4. Trả `404` hoặc `403` theo convention hiện có khi entity không tồn tại trong tenant.
5. Không cho payload tenant ghi đè tenant hiện tại.

Pattern này tái sử dụng `ensureEntityInTenant` nhưng không dùng tenant filter cho Structured Node.

### Kiểm tra Structured Node

Khi attach:

1. Resolve Structured Node bằng `id` hoặc `documentId`.
2. Đảm bảo node tồn tại.
3. Đảm bảo node thuộc Structured Tree có status `active` cho reverse lookup/public usage.
4. Cho phép attach theo status node:
   - `active`: attach bình thường;
   - `draft`: chỉ trong ngữ cảnh biên soạn được cấp feature `learning.learning-object.manage`; không xuất reverse lookup public mặc định;
   - `archived`: không tạo hoặc tái kích hoạt link mới.
5. Kiểm tra tree/node không thuộc tenant.
6. Không cho tenant tạo, sửa hoặc xóa node qua API Learning Management.

Cho dữ liệu MATH-2018 hiện có:

- cây `MATH-2018` hiện trong DB có `status=draft`;
- 1.364 node hiện có `status=draft`;
- các node type hiện có là `section`, `grade`, `domain`, `strand`, `topic`, `content`, `requirement`;
- không tìm thấy node type `criterion` trong dữ liệu MATH-2018 hiện tại;
- số lượng: 32 section, 12 grade, 50 domain, 71 strand, 286 content, 117 topic, 796 requirement;
- toàn bộ node type hiện có có `status=active`;
- chưa có dữ liệu node `active` hoặc `archived` trong MATH-2018 thực tế hiện được kiểm tra.

Do đó, giai đoạn implementation không được giới hạn node type `criterion`. Nó phải cho phép tất cả node type, đồng thời có thể hỗ trợ filter preference hoặc đề xuất node phù hợp dựa trên node type.

Khi node bị archive:

- không xóa link;
- link active có thể được giữ để lịch sử;
- truy vấn link mới không trả node archive;
- reverse lookup mặc định chỉ trả link active và node active.
- UI không cho gắn thêm node archive.

Khi node ở trạng thái draft:

- link có thể tồn tại trong tenant authoring context;
- reverse lookup mặc định có thể loại node draft;
- tenant khác chưa có licensing không nhìn thấy tài nguyên dù node draft nằm trong cây platform;
- việc publish node/tree cho reverse lookup công khai hoặc cross-tenant trong tương lai phải là quyết định nền tảng.

Khi node thay đổi nội dung:

- link không sao chép tiêu chuẩn hoặc nội dung node;
- link tiếp tục trỏ tới node hiện tại;
- nếu cần snapshot tương lai thì lưu metadata/version tại join level, không thay đổi node hiện hữu.

### Tenant reverse lookup

Khi truy vấn học liệu từ node:

1. Resolve node public/platform.
2. Query link active có tenant bằng tenant hiện tại.
3. Populate Learning Object.
4. Chỉ trả Learning Object có cùng tenant và status phù hợp.
5. Không có licensing nào có thể mở rộng tenant trong giai đoạn 1.

### Đánh giá hard-delete Learning Object

Code hiện tại hard-delete Learning Object bằng `strapi.db.query(LEARNING_OBJECT_UID).delete(...)` tại `cogi-admin/src/api/learning-management/services/learning-management.ts:1649-1652`.

Đến khi join table được thiết kế:

- chưa xác minh join relation có `ON DELETE CASCADE`, restrict hoặc orphan behavior;
- chưa xác minh Strapi lifecycle có dọn join relation hay xóa vật lý tự động;
- chưa xác minh hành vi khi học liệu xóa có link active hoặc archived;
- không sửa cơ chế delete hiện tại trong giai đoạn thiết kế;
- implementation join trước phải thêm test regression hard-delete;
- lựa chọn sau xác minh: archive-first + chặn delete, hoặc cascade archived history theo quyết định retention.

Khuyến nghị thiết kế an toàn:

- khi chưa có quy tắc retention, chặn delete Learning Object nếu còn link active;
- archive link trước khi hard-delete nếu chủ hệ thống cho phép hard-delete;
- không để orphan link hoặc liên kết trỏ tới Learning Object không tồn tại;
- không thay đổi soft/archive trạng thái Learning Object trước khi chạy test toàn bộ.

Payload của tenant B không được nhận Learning Object tenant A.

## 6. API đề xuất

Các route nên nằm trong learning management và dùng feature key `learning.learning-object.manage`.

### 6.1. Liệt kê cây dùng chung

`GET /learning-management/curriculum-trees`

Query:

```text
status=active
search=MATH
page=1
pageSize=25
```

Với MATH-2018 hiện đang `draft`, API biên soạn có thể mặc định trả `status=draft` trong authoring context; route public chỉ publish dữ liệu `active` theo policy nền tảng.

Response mẫu:

```json
{
  "success": true,
  "data": [
    {
      "id": 12,
      "documentId": "math2018doc",
      "treeCode": "MATH-2018",
      "title": "Chương trình Giáo dục phổ thông 2018 - Toán",
      "status": "active"
    }
  ],
  "meta": {
    "pagination": {
      "page": 1,
      "pageSize": 25,
      "total": 1
    }
  }
}
```

Policy:

- authentication bắt buộc;
- tenant permission `learning.learning-object.manage`;
- không cần platform-admin;
- tenant không thể thay đổi tree.

### 6.2. Duyệt node/cây

`GET /learning-management/curriculum-trees/:treeRef/nodes`

Query:

```text
parentId=
nodeType=criterion
status=active
search=phân số
limit=50
offset=0
```

Response mẫu:

```json
{
  "success": true,
  "data": [
    {
      "id": 208,
      "documentId": "criterion208",
      "keyCode": "MATH5-SN-01",
      "title": "Nhận biết phân số",
      "nodeType": {
        "typeCode": "criterion"
      },
      "status": "active",
      "parent": {
        "id": 205,
        "documentId": "req205"
      }
    }
  ],
  "meta": {
    "pagination": {
      "limit": 50,
      "offset": 0,
      "total": 1
    }
  }
}
```

API hierarchy có thể:

`GET /learning-management/curriculum-trees/:treeRef/hierarchy`

Phản hồi cấu trúc giống `structured-node.hierarchy`, nhưng chỉ cho tenant read.

### 6.3. Xem node đã gắn vào Learning Object

`GET /learning-management/learning-objects/:learningObjectRef/curriculum-links`

Query tùy chọn:

```text
status=active
purpose=learn
treeRef=MATH-2018
```

Response mẫu:

```json
{
  "success": true,
  "data": [
    {
      "id": 501,
      "documentId": "link501",
      "purpose": "learn",
      "status": "active",
      "structuredNode": {
        "id": 208,
        "documentId": "criterion208",
        "keyCode": "MATH5-SN-01",
        "title": "Nhận biết phân số"
      },
      "tree": {
        "id": 12,
        "documentId": "math2018doc",
        "treeCode": "MATH-2018"
      }
    }
  ]
}
```

### 6.4. Gắn liên kết

`POST /learning-management/learning-objects/:learningObjectRef/curriculum-links`

Request mẫu:

```json
{
  "structuredNode": "criterion208",
  "purposes": ["learn", "practice"],
  "metadata": {
    "source": "manual",
    "note": "Bài luyện nhận biết phân số"
  }
}
```

Backend:

- normalize `structuredNode` thành documentId hoặc numeric id;
- kiểm tra learning object thuộc tenant;
- kiểm tra node tồn tại và thuộc tenant-read authoring scope;
- kiểm tra node không `archived`;
- cho phép node `draft` trong authoring context theo feature hiện có;
- trong authoring context, kiểm tra node thuộc tree draft/active có quyền tham chiếu; trong public/reverse lookup mặc định, yêu cầu tree và node active;
- validate purposes thuộc enum;
- tạo một link per purpose;
- nếu cặp đã tồn tại và status `active`, trả chính bản ghi thay vì duplicate;
- nếu cặp đã archive, tái kích hoạt cùng `documentId/id` cũ, cập nhật `reactivatedAt`, `updatedBy`, audit và metadata;

Response mẫu:

```json
{
  "success": true,
  "data": {
    "created": 2,
    "reactivated": 0,
    "links": [
      {
        "id": 501,
        "documentId": "link501",
        "purpose": "learn",
        "status": "active"
      },
      {
        "id": 502,
        "documentId": "link502",
        "purpose": "practice",
        "status": "active"
      }
    ]
  }
}
```

`purposes` là request convenience; DB vẫn lưu từng purpose thành một bản ghi.

### 6.5. Gỡ một liên kết

`DELETE /learning-management/curriculum-links/:linkRef`

Hoặc:

`POST /learning-management/curriculum-links/:linkRef/archive`

Khuyến nghị dùng `POST .../archive` để tách archive khỏi HTTP DELETE và preserve history.

Backend:

- resolve link;
- kiểm tra `link.tenant = tenantId`;
- archive và cập nhật `updatedBy`;
- không sửa Structured Node;
- không sửa Learning Object.

Nếu gỡ theo một cặp node/purpose, API cũng có thể nhận:

```json
{
  "learningObject": "lo-document-id",
  "structuredNode": "criterion208",
  "purpose": "practice"
}
```

### 6.6. Tra cứu Learning Objects từ node

`GET /learning-management/curriculum-nodes/:nodeRef/learning-objects`

Query:

```text
purpose=learn
status=active
page=1
pageSize=25
search=phân số
```

Backend:

- resolve node không tenant;
- query link tenant hiện tại;
- lọc `link.status=active`;
- lọc `node.status=active`;
- populate learning object;
- lọc `learningObject.tenant=tenantId`;
- trả Learning Object tenant sở hữu.

Response mẫu:

```json
{
  "success": true,
  "data": [
    {
      "id": 33,
      "documentId": "lo33",
      "code": "TOAN5-PHAN-SO-01",
      "title": "Nhận biết phân số",
      "learningObjectStatus": "active",
      "links": [
        {
          "purpose": "learn",
          "status": "active"
        },
        {
          "purpose": "practice",
          "status": "active"
        }
      ]
    }
  ],
  "meta": {
    "pagination": {
      "page": 1,
      "pageSize": 25,
      "total": 1
    }
  }
}
```

### Quy tắc status HTTP

- `400`: ref không hợp lệ hoặc purpose không hợp lệ;
- `403`: Learning Object/link thuộc tenant khác;
- `404`: node hoặc learning object không tồn tại trong scope;
- `409`: conflict nếu muốn cứng unique hoặc thay đổi liên kết không hợp lệ;
- `200/201`: attach hoặc archive thành công.

## 7. Phân quyền

Các thao tác tenant đều yêu cầu:

- authenticated user;
- tenant context hợp lệ;
- feature key `learning.learning-object.manage`.

Không thêm giới hạn theo từng người trong giai đoạn 1 nếu nghiệp vụ chưa yêu cầu. Quyền trên user phải tuân theo tenant role/feature hiện có.

Route platform read:

- không sử dụng middleware `is-platform-admin`;
- sử dụng tenant policy và dữ liệu Structured Node chỉ đọc.

Các thao tác tenant không được phép:

- tạo/sửa/archive Structured Tree;
- tạo/sửa/archive Structured Node;
- thay đổi node type;
- thay đổi `requirement` hoặc `criterion`;
- xem liên kết/learning object tenant khác;
- truy cập Storage tenant khác.

Cross-tenant licensing chưa được triển khai. Khi sau này xuất hiện grant, API reverse lookup có thể dùng grant filter nhưng không dùng nó để thay đổi tenant ownership trong link.

## 8. Thiết kế frontend

### 8.1. Vùng trong Learning Object Management

Trong modal Learning Object hiện có ở `LearningObjectManagementPage.jsx:1068`, thêm tab hoặc section:

**Liên kết chương trình / Tiêu chí cần đạt**

UI cần:

- Learning Object đang edit;
- dropdown/select tree;
- search node;
- tree browser;
- checkbox hoặc action chọn node;
- purpose checkbox: learn/practice/assess;
- danh sách link hiện hữu;
- action archive;
- trạng thái active/archive;
- loading/error/success.
- hiển thị badge node status `draft/active/archived`;
- cho phép chọn draft trong authoring context;
- không cho chọn archived;
- hiển thị node type để tenant không bị giới hạn ở criterion;
- hiển thị cây và node bằng `treeCode + keyCode` cùng `documentId/id` khi cần hỗ trợ.

Luồng:

1. Người quản lý mở Learning Object.
2. UI load link hiện tại của learning object.
3. Chọn một Structured Tree active.
4. UI load hierarchy hoặc node criteria.
5. Tìm kiếm và chọn nhiều node.
6. Chọn ít nhất một purpose.
7. Gọi API attach batch.
8. Refresh danh sách link.
9. Gỡ liên kết gọi archive API.

Không thêm chức năng chỉnh sửa node hoặc tạo tiêu chí cho tenant.

Knowledge Node phải nằm độc lập trong form hiện có và không bị dùng thay thế cho Structured Node.

### 8.2. Trình duyệt cây

Tái sử dụng các mẫu UI hiện có trong:

- `PlatformStructuredTreeManager.jsx`;
- helpers hierarchy/search tại file này;
- `platformApi.js`;
- `structuredNodeHtml.js`.

Không cấp tenant quyền gọi `/platform/structured-tree` vì route này dùng platform-admin middleware.

Triển khai cần tạo API frontend client tenant-read tương ứng, có thể thêm trong `learningObjectApi.js`.

### 8.3. Chiều ngược: tra cứu theo tiêu chí

Có thể bổ sung một tab hoặc panel trong Learning Object Management:

- chọn MATH-2018;
- chọn node;
- hiển thị học liệu tenant liên quan;
- lọc purpose;
- mở Learning Object detail.

Không bắt buộc route riêng trong giai đoạn 1. Có thể là panel trong cùng trang.

### 8.4. Nguyên tắc đánh giá

UI không hiển thị kết luận đạt/chưa đạt tự động từ link hoặc progress.

Nếu có dữ liệu minh chứng trong tương lai, UI chỉ hỗ trợ:

- trình bày kết quả/chấm điểm hiện có;
- nhóm minh chứng theo node/criterion;
- cho phép giáo viên hoặc chuyên gia xem xét;
- lưu quyết định con người và lịch sử (ngoài giai đoạn 1).

## 9. Tác động các module

### Learning Path

- Không có thay đổi schema bắt buộc.
- Link curriculum không tự thêm Learning Object vào learning path.
- Không tự động tạo unlock condition.
- Learning Object có thể vẫn xuất hiện trong nhiều mục tiêu học tập.

### Knowledge Node

- Không thay đổi.
- Learning Object có thể vừa liên kết Knowledge Node của tenant vừa liên kết Structured Node nền tảng.
- Không migration hoặc auto-sync.

### Question Bank

- Không thay đổi Question schema.
- Question tiếp tục là tài nguyên con của Learning Object hoặc Assessment.
- Có thể map riêng Question ↔ criterion trong tương lai, nhưng không tự động suy ra từ Learning Object.
- Không tạo evidence giai đoạn 1.

### Assessment

- Không thay đổi Assessment Version, Session, Attempt hoặc Answer.
- Assessment có thể được dùng làm mục đích `assess` thông qua Learning Object hoặc là tài nguyên liên kết trong tương lai.
- Không sao chép câu hỏi.
- Không thêm `criterion` trực tiếp vào assessment answer trong giai đoạn 1.

### Assignment

- Không thay đổi task/rubric/submission.
- Assignment không tự trở thành Learning Object.
- Assignment có thể là nguồn minh chứng tương lai; giai đoạn 1 chỉ tạo mapping tại Learning Object nếu nghiệp vụ có resource tương ứng.

### Game

- Không thay đổi Game, Participant hoặc Event.
- Không map game XP sang criterion.
- Game event vẫn chỉ là kết quả hoạt động.

### Student Learning Object Progress

- Không thay đổi model.
- Không coi `completed` là đạt criterion.
- Không thay đổi score, completion hoặc attempt semantics.

### Learning Package Import

- Import không ghi `Structured Node` links.
- `upsertLearningObjects` cập nhật Learning Object và Knowledge Node nhưng không cập nhật join curriculum: `learning-package-import.ts:876-936`.
- Re-import giữ nguyên link curriculum active hiện có nếu service không thay đổi quan hệ đó.
- Không nên cho package import cấu hình Structured Node trong giai đoạn 1 trừ khi package được chủ hệ thống phê duyệt.

## 10. Rủi ro và xử lý

| Rủi ro | Xử lý thiết kế |
|---|---|
| Tenant gửi dữ liệu liên kết tenant khác | Resolve Learning Object bằng tenant filter và reject |
| Tenant gửi node thuộc tenant hoặc không tồn tại | Resolve node không tenant nhưng bắt buộc active và tồn tại |
| Duplicate link/purpose | Unique DB key và upsert idempotent |
| Learning Object archive | Cho phép giữ lịch sử link; mặc định reverse lookup loại bỏ LO không active |
| Learning Object hard-delete | Cơ chế hiện tại là hard-delete trực tiếp trong `deleteLearningObject`; chưa xác minh FK/cascade của join table. Cần regression trước khi thay đổi |
| Structured Node archive | Không xóa link; ngăn gắn mới |
| Structured Node đổi tree hoặc parent | Link trỏ tới node ID/documentId ổn định, không sao chép nội dung |
| Re-import Learning Object | Không thay đổi link bảng riêng |
| Race condition attach | Kiểm tra trước và DB unique index |
| Cross-tenant data leak | Filter tenant ở link và learningObject; không expose owner A |
| Tự động đạt criterion | Không triển khai scoring-to-attainment |
| Purpose duplication | Một purpose per row |
| Node criterion được sửa | Join không copy criterion; UI hiển thị node hiện tại |

## 11. Tình huống MATH-2018

1. Tenant A tạo Learning Object bằng API Learning Object hiện có.
2. Tenant A có feature `learning.learning-object.manage`.
3. Tenant A gọi curriculum-trees và chọn `MATH-2018`.
4. UI duyệt toàn bộ cấp node; dữ liệu thực tế MATH-2018 hiện là draft và không có node type criterion.
5. Tenant A trong authoring context có thể chọn ba node thực tế như `topic`, `content`, `requirement`.
6. Tenant A gắn các node với purpose `learn` và `practice`.
7. Backend tạo tối đa hai link per node/purpose.
8. API reverse lookup hiển thị Learning Object cho Tenant A.
9. Tenant B gọi reverse lookup và nhận rỗng đối với Learning Object Tenant A.
10. Người quản trị thay đổi hoặc archive link không sửa MATH-2018.
11. Quan hệ Learning Object ↔ Knowledge Node tenant A không thay đổi.
12. Student progress chỉ ghi trạng thái completion; không tự tạo criterion attainment.

## 12. Các bước triển khai nhỏ

### Bước 1: Content-type và repository

- Tạo schema link;
- thêm tenant/document relation;
- thêm enum purpose/status;
- thiết kế unique constraint.

Kiểm thử:

- tenant owner bắt buộc;
- duplicate purpose bị chặn;
- link orphan không được tạo.

### Bước 2: Service tenant-scope

- resolver Learning Object;
- resolver Structured Node;
- attach/attach batch;
- archive;
- list;
- reverse lookup.

Kiểm thử:

- Tenant A không attach Learning Object Tenant B;
- invalid node trả 404/400;
- archive node không tạo link mới;
- active node mới có thể tạo link.

### Bước 3: API learning management

- route list trees;
- hierarchy/node browse;
- links của Learning Object;
- attach/archive;
- reverse lookup.

Kiểm thử:

- route thiếu tenant context trả 400;
- thiếu feature trả forbidden;
- Tenant B không nhận data Tenant A.

### Bước 4: Frontend client

- API wrapper trong `learningObjectApi.js`;
- model normalized cho tree/node/link;
- loading/error handling.

Kiểm thử:

- documentId và numeric id đều hoạt động;
- chọn nhiều node và purpose;
- duplicate selection không duplicate link;
- archive refresh đúng.

### Bước 5: UI

- thêm curriculum tab/section;
- tree browser/search;
- selected purpose control;
- existing links table;
- reverse lookup panel.

Kiểm thử:

- Knowledge Node UI không bị ảnh hưởng;
- tenant không có quyền platform node không có action edit;
- Xóa/gỡ link không xóa node.

### Bước 6: Package/import và regression

- xác nhận re-import Learning Object không xóa link;
- regression Learning Object CRUD;
- regression Knowledge Node;
- regression Assessment/Assignment/Game/Progress;
- kiểm tra tenant isolation.

## 13A. Danh sách đầu ra triển khai đã chốt

### Schema cần triển khai

1. Content-type `learning-object-structured-node-link`.
2. Quan hệ tenant, Learning Object, Structured Node.
3. Enum purpose và link status.
4. Audit fields và JSON audit events.
5. Unique composite index `(tenant, learningObject, structuredNode, purpose)`.
6. Index phục vụ reverse lookup `(tenant, structuredNode, status)` và `(tenant, learningObject, status)`.
7. Lifecycle/archive-before-reactivate behavior.

### API cần triển khai

1. `GET /learning-management/curriculum-trees`.
2. `GET /learning-management/curriculum-trees/:treeRef/nodes`.
3. `GET /learning-management/curriculum-trees/:treeRef/hierarchy`.
4. `GET /learning-management/learning-objects/:learningObjectRef/curriculum-links`.
5. `POST /learning-management/learning-objects/:learningObjectRef/curriculum-links`.
6. `POST /learning-management/curriculum-links/:linkRef/archive`.
7. `GET /learning-management/curriculum-nodes/:nodeRef/learning-objects`.

Tất cả route tenant đều giữ `learning.learning-object.manage` và tenant context bắt buộc.

### UI cần triển khai

1. Trong Learning Object modal/page: tab `Liên kết chương trình`.
2. Tree/browser/search/filter theo node type và node status.
3. Multi-select node cùng purpose learn/practice/assess.
4. Danh sách link active/archived và action reattach/archive.
5. Panel reverse lookup từ node sang Learning Objects tenant.
6. Không hiển thị action edit Structured Tree/Node cho tenant.
7. Không hiển thị kết luận đạt/chưa đạt tự động.

## 13B. Những điểm chưa xác minh được

- Không xác minh được FK/cascade chính xác của join table vì join table chưa tồn tại.
- Không xác minh được policy publish của Structured Tree và Structured Node; code có status enum nhưng MATH-2018 DB thực tế đang draft.
- Không xác minh được node type `criterion` trong MATH-2018; dữ liệu thực tế hiện có 796 requirement và không có criterion.
- Không xác minh được tenant nào được phép xem một node draft hay một tree draft ngoài context biên soạn.
- Không xác minh được retention của link khi Learning Object hard-delete.
- Không xác minh được hành vi orphan khi relation Strapi bị xóa; cần integration test sau khi schema tồn tại.
- Không xác minh được JSON export/import nguồn cục bộ `COGI_Toan_2018_...V1.json`; file hiện chỉ có metadata nguồn và không chứa sections/nodes.

## 13. Quyết định còn cần chủ hệ thống xác nhận

Các quyết định đã chốt bổ sung:

- link dùng `active/archived`;
- reattach dùng chính bản ghi archived cũ và lưu audit;
- node cho phép attach ở mọi node type;
- attach node draft được phép trong authoring context;
- archived node không được attach/tái kích hoạt;
- `learning.learning-object.manage` là feature permission duy nhất trong giai đoạn 1;
- tenant isolation bắt buộc ở backend;
- đánh giá criterion do con người thực hiện.

Các điểm vẫn cần xác nhận:

1. Khi Learning Object bị hard-delete: chặn delete hay archive-first/cascade sau khi khảo sát join behavior?
2. Khi Structured Node bị archive: link active có hiển thị trong reverse lookup hay chỉ giữ cho lịch sử?
3. Khi Structured Tree hoặc Node chuyển từ draft sang active: link tạo trong authoring context có tự mở rộng reverse lookup hay cần publish riêng?
4. Link draft có phải xuất hiện trong reverse lookup của tenant hay luôn tách authoring/public context?
5. Có giới hạn purpose theo từng node type hay cho phép mọi node type kết hợp với cả ba purpose?
6. Cây nào tenant được phép tham chiếu mặc định: mọi tree draft/active hay whitelist tree/tổ chức?
7. Có bắt buộc `createdBy/updatedBy` hoặc chỉ cần audit JSON?
8. Khi node thay đổi body/criterion: liên kết có giữ node hiện tại hay lưu snapshot version tại join level?
9. Attach batch cần toàn bộ atomic hay cho phép partial success với rollback từng mục?
10. Có cần unique index theo numeric relations hay chỉ application-level uniqueness trước khi migration unique được chuẩn hóa?

## 14. Khuyến nghị quyết định triển khai

Khuyến nghị giai đoạn implementation đầu tiên:

- dùng join content-type độc lập;
- dùng một purpose per link;
- dùng status `active/archived`;
- cho phép nhiều node type; không giới hạn `criterion`;
- phân biệt authoring node `draft` với public reverse lookup `active`;
- dùng tenant owner là tenant sở hữu Learning Object;
- dùng feature key `learning.learning-object.manage`;
- cho tenant read Structured Tree/Node bằng API tenant-read mới;
- giữ hard-delete hiện có cho đến khi hoàn tất regression và quyết định retention;
- dùng unique index và atomic attach batch;
- lưu audit cho archive/reactivate;
- không tạo cross-tenant grant;
- không import hoặc migration Structured Node;
- không tự suy ra criterion attainment.

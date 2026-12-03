# GIS УГАТУ — React + Node.js + Leaflet + PostGIS

## Стек

| Сервис   | Технология                        | Порт  |
|----------|-----------------------------------|-------|
| db       | PostgreSQL 16 + PostGIS 3.4       | 5432  |
| backend  | Node.js / Express + pg            | 3000  |
| frontend | React 19 + Vite + react-leaflet 5 | 5173  |

## Запуск на другом ПК

Установите Git и Docker Desktop, запустите Docker Desktop и дождитесь запуска движка. На Linux подойдут Docker Engine и Docker Compose v2.

```bash
git clone https://github.com/SpoNNN/prjct_test.git
cd prjct_test
docker compose up -d --build --wait
```

При первом запуске PostGIS автоматически загрузит исходные данные из `db/init/`. Для запуска нужны свободные порты 5173, 3000 и 5432.

Откройте [карту](http://localhost:5173/) или [версию ИСУ](http://localhost:5173/isu/). Для проверки бэкенда откройте [список слоёв](http://localhost:3000/api/layers).

Чтобы остановить проект с сохранением данных базы, выполните `docker compose stop`.

### Если нужно пересоздать БД с нуля

Эта команда удалит том `pgdata` вместе с локальными изменениями в базе.

```bash
docker compose down -v
docker compose up -d --build --wait
```

## API Backend

| Метод | Путь                              | Описание                                      |
|-------|-----------------------------------|-----------------------------------------------|
| GET   | `/api/layers`                     | Реестр слоёв: layer, layer_group, floor, features |
| GET   | `/api/layers/:layer?floor=N`      | GeoJSON FeatureCollection (WGS84, EPSG:4326)  |
| GET   | `/api/route/rooms`               | Список аудиторий для маршрута                 |
| PATCH | `/api/rooms/:floor/:id`          | Сохранение атрибутов аудитории по `properties.room_id` |
| GET   | `/api/rooms/:floor/:id/image`    | Изображение аудитории |
| GET   | `/api/room-occupancy?room=201&date=2026-11-27&from=1&to=6` | Занятость аудитории корпуса 6 по парам включительно |
| GET   | `/api/room-occupancy/floor/2?date=2026-11-27&from=1&to=6` | Занятость аудиторий этажа за выбранные пары |
| GET   | `/api/route?stops=room_1_101,room_3_317` | Маршрут дверь → коридор → лестница → дверь, по этажам (`legs`) |

Пример:
```
GET /api/layers/аудитории?floor=1
```

Кнопка «Занятость аудитории» в карточке помещения проверяет выбранную дату и пары по [расписанию УУНиТ](https://schedule.uust.ru/). По умолчанию выбраны сегодняшний день по времени Уфы и пары 1–6. Если аудиторий нет в справочнике или расписание недоступно, карточка показывает сообщение.

Подключено расписание на 2026/2027 учебный год. При его смене обновите `ACADEMIC_YEAR` и `SEMESTER_ID` в `backend/routes/room-occupancy.js` по календарю сервиса УУНиТ.

Кнопка «Редактировать» в карточке аудитории сохраняет атрибуты в PostGIS. Для базы, созданной до появления этой кнопки, добавьте идентификаторы аудиторий и обновите представление поиска. Инициализация новой базы выполняет эти скрипты автоматически.

```powershell
Get-Content -Raw -Encoding UTF8 db/init/81_room_ids.sql | docker compose exec -T db psql -v ON_ERROR_STOP=1 -U gis -d gis_uust
$routing = Get-Content -Raw -Encoding UTF8 db/init/zz_routing.sql
$routing.Substring($routing.IndexOf('CREATE OR REPLACE VIEW')) | docker compose exec -T db psql -v ON_ERROR_STOP=1 -U gis -d gis_uust
```

Классическая карта открывается по `/`, а оформление в стиле ИСУ доступно по `/isu/`. Ссылки `/rooms/<этаж>/<room_id>` и `/isu/rooms/<этаж>/<room_id>` открывают одну аудиторию в соответствующем оформлении.

В правом верхнем углу версии `/isu/` кнопка «Занятость аудиторий» включает подсветку текущего этажа. Красный означает занятость на всех выбранных парах, жёлтый на части пар, зелёный отсутствие занятий по расписанию. Серый обозначает отсутствие данных.

Фотография загружается в форме редактирования. Поддерживаются JPG, PNG и WebP до 5 МБ. Нажатие на фото открывает файл в полном размере.

Для существующей базы с идентификаторами аудиторий примените миграцию изображений.

```powershell
Get-Content -Raw -Encoding UTF8 db/init/82_room_images.sql | docker compose exec -T db psql -v ON_ERROR_STOP=1 -U gis -d gis_uust
```

## Структура проекта

```
project/
├── docker-compose.yml
├── README.md
├── db/
│   └── init/                   ← SQL выполняется автоматически при старте БД
│       ├── 00_extensions.sql   ← CREATE EXTENSION postgis + CREATE SCHEMA
│       ├── 01..78_*.sql        ← 78 таблиц (по слою × этажу)
│       ├── 79__6к_коридоры.sql ← коридоры, нарисованные вручную (слой «коридоры»)
│       ├── 80__6к_аудитории_доп_поля.sql ← площадь, ПК, проекторы, ответственные из 6k.gpkg
│       └── 99_views.sql        ← v_all_layers, v_layers_registry
├── backend/
│   ├── Dockerfile
│   ├── app.js
│   ├── db.js                   ← пул pg
│   ├── routes/
│   │   ├── layers.js           ← /api/layers
│   │   ├── route.js            ← /api/route
│   │   └── navgrid.js          ← навигационная сетка этажей + A*
│   └── bin/www
└── frontend/
    ├── Dockerfile
    ├── vite.config.js
    └── src/
        ├── App.jsx             ← карта + sidebar (слои, этажи, свойства)
        └── App.css
```

## База данных

Схема `info_schema_2`, 78 таблиц (корпус 6, этажи 1–6).

**Категории слоёв:**
- *Архитектура*: аудитории, двери, окна, стены_внутренние, стены_наружные, лестница, пол, потолок, фундамент
- *Инженерные сети*: водопровод, отопление_и_вентиляция, кабель, эл_сети, электролинии, электроосвещение, телефонные_линии, линии_связи_и_телефоны, трубы_отопления

**Главные VIEW:**
- `v_all_layers` — все объекты с колонками `layer`, `layer_group`, `corp`, `floor`, `geom` (EPSG:3857), `geom_4326` (WGS84), `properties` (jsonb)
- `v_layers_registry` — сводная таблица слоёв для выпадающих списков

## Подключение QGIS

В QGIS добавить соединение PostgreSQL:
- Host: `localhost`, Port: `5432`
- Database: `gis_uust`, User: `gis`, Password: `gis`
- Schema: `info_schema_2`

## Маршрутизация

Граф строится в backend (`routes/navgrid.js`) при первом запросе маршрута:
каждый этаж растеризуется в сетку 0.4 ед. EPSG:3857: коридоры — основной путь, остальной пол — со штрафом,
аудитории и стены вырезаются, двери прорезают стены.
Из аудитории выходим через дверь, чужие аудитории — только со штрафом. Лестничные клетки — марши слоя
`лестница`, перекрывающиеся в плане на соседних этажах. Поиск — A* по всем этажам сразу.

Этаж объекта берётся из имени таблицы (`6кNэ …`): поле `floor` в исходных данных местами заполнено неверно.

> Backend в Docker на Windows не видит изменений файлов — после правок: `docker compose restart backend`.

После изменения зависимостей фронтенда или `vite.config.js` обновите его образ командой `docker compose up -d --build --no-deps frontend`.
> Если БД уже создана, обновить VIEW: `docker exec -i project-db-1 psql -U gis -d gis_uust < db/init/99_views.sql`
> и затем то же для `db/init/zz_routing.sql`.

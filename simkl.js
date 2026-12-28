// Собрано build.py из lampa/core.js и plugins/simkl/plugin.js.
// Правки вносятся в исходники, этот файл перезаписывается.
// Общая обвязка для плагинов Lampa: запуск, манифест, стили, доступ к открытой
// карточке фильма и сеть. Файл вклеивается в начало каждого плагина сборкой
// (build.py), так что в рантайме он уже часть плагина и отдельным запросом не
// тянется.
(function () {
    'use strict';

    // Два собранных плагина несут по своей копии ядра. Первая выигрывает —
    // API у них одинаковое, а двойное определение ничего не даёт.
    if (window.LampaCore) return;

    var Core = {};

    // Lampa поднимается не мгновенно, а как расширение браузера плагин
    // выполняется вообще раньше страницы. Ждём готовности обоих.
    function waitForLampa(attempt, ready, giveup) {
        var available = typeof Lampa !== 'undefined' && Lampa.Storage && Lampa.Component &&
            Lampa.Activity && Lampa.Controller && Lampa.Listener && typeof window.$ === 'function';

        if (available) {
            if (window.appready) return ready();

            return Lampa.Listener.follow('app', function (e) {
                if (e.type === 'ready') ready();
            });
        }

        if (attempt > 300) return giveup();

        setTimeout(function () { waitForLampa(attempt + 1, ready, giveup); }, 200);
    }

    // Часть плагинов кладёт в Manifest.plugins объект, часть — массив. Приводим
    // к массиву: иначе второй установленный плагин затирает запись первого, и
    // тот пропадает из списка расширений.
    function registerManifest(manifest) {
        if (!Array.isArray(Lampa.Manifest.plugins)) {
            Lampa.Manifest.plugins = Lampa.Manifest.plugins ? [Lampa.Manifest.plugins] : [];
        }

        var known = Lampa.Manifest.plugins.some(function (plugin) {
            return plugin && plugin.name === manifest.name;
        });

        if (!known) Lampa.Manifest.plugins.push(manifest);
    }

    // options: { flag, manifest, styles: { id, css }, start }
    Core.boot = function (options) {
        // Плагин может приехать дважды: и как расширение браузера, и из списка
        // плагинов Lampa. Второй раз просто выходим.
        if (window[options.flag]) return;
        window[options.flag] = true;

        waitForLampa(0, function () {
            registerManifest(options.manifest);
            if (options.styles) Core.addStyles(options.styles.id, options.styles.css);
            options.start();
        }, function () {
            console.error(options.manifest.name + ': Lampa так и не появилась, сдаёмся');
        });
    };

    Core.addStyles = function (id, css) {
        if (document.getElementById(id)) return;

        var style = document.createElement('style');
        style.id = id;
        style.textContent = css;
        document.head.appendChild(style);
    };

    Core.stored = function (name, fallback) {
        return String(Lampa.Storage.get(name, fallback) || fallback);
    };

    // Разные источники зовут тип по-разному, а часть карточек не несёт его
    // вовсе — тогда опознаём по полям, которые есть только у сериалов.
    Core.cardMethod = function (data) {
        if (!data) return 'movie';
        if (data.method === 'movie' || data.method === 'tv') return data.method;
        if (data.media_type === 'movie' || data.media_type === 'tv') return data.media_type;
        if (data.type === 'movie' || data.type === 'tv') return data.type;
        return (data.number_of_seasons || data.first_air_date || data.name) ? 'tv' : 'movie';
    };

    Core.cardYear = function (card) {
        var year = Number(String((card && (card.release_date || card.first_air_date)) || '').slice(0, 4));
        return year || 0;
    };

    Core.cardTitle = function (card) {
        return (card && (card.title || card.name || card.original_title || card.original_name)) || '';
    };

    // Открытая карточка целиком: сама запись, её тип и корень активности.
    // Искать по документу нельзя — прошлые карточки остаются в DOM, и запрос
    // вернёт кнопки фильма, который человек уже закрыл.
    function currentCard() {
        var active = Lampa.Activity.active();
        var card = active && active.card;

        if (!card || !card.id || !active.activity) return null;

        var method = (active.method === 'movie' || active.method === 'tv')
            ? active.method
            : Core.cardMethod(card);

        return { card: card, method: method, render: active.activity.render(), activity: active.activity };
    }

    Core.currentCard = currentCard;

    // 'complite' — опечатка самой Lampa, событие приходит именно так
    Core.onFullCard = function (callback) {
        Lampa.Listener.follow('full', function (e) {
            if (e.type !== 'complite') return;

            var ctx = currentCard();
            if (ctx) callback(ctx);
        });
    };

    // Свежие сборки Lampa разметили карточку заново, старые ещё живут со
    // старыми классами — ищем по обоим.
    Core.cardButtons = function (ctx) {
        return ctx.render.find('.full-start-new__buttons, .full-start__buttons');
    };

    Core.cardLeft = function (ctx) {
        return ctx.render.find('.full-start-new__left, .full-start__left');
    };

    // Кнопка в ряду под постером. Разметку копируем у родных кнопок: Lampa сама
    // и стилизует её, и прячет подпись у второстепенных.
    // options: { className, icon, title, onEnter, after }
    Core.cardButton = function (ctx, options) {
        var container = Core.cardButtons(ctx);
        if (!container.length || container.find('.' + options.className).length) return null;

        var button = $(
            '<div class="full-start__button selector ' + options.className + '">' +
            (options.icon || '') +
            '<span>' + (options.title || '') + '</span>' +
            '</div>'
        );

        button.on('hover:enter', options.onEnter);

        var anchor = options.after ? container.find(options.after) : $();
        if (anchor.length) button.insertAfter(anchor.first());
        else container.prepend(button);

        return button;
    };

    // Строка вроде «сезон · серия» под названием. Кладём её туда же, куда
    // Lampa кладёт свои детали, чтобы она не висела отдельным блоком.
    Core.cardDetails = function (ctx, className, html) {
        var line = ctx.render.find('.' + className);

        if (!line.length) {
            line = $('<div class="full-start-new__details ' + className + '"></div>');

            var rate = ctx.render.find('.full-start-new__rate-line');
            var details = ctx.render.find('.full-start-new__details').not('.' + className);
            var left = Core.cardLeft(ctx);

            if (rate.length) line.insertAfter(rate.first());
            else if (details.length) line.insertAfter(details.first());
            else if (left.length) left.append(line);
            else return null;
        }

        line.html(html);
        return line;
    };

    function encodeBody(options) {
        if (options.form) {
            return Object.keys(options.form).map(function (name) {
                return encodeURIComponent(name) + '=' + encodeURIComponent(options.form[name]);
            }).join('&');
        }

        return options.body === undefined ? null : JSON.stringify(options.body);
    }

    // Свой XHR, а не Lampa.Reguest: тому нельзя передать заголовки, а без
    // Authorization запрос к чужому API не пройдёт. TMDB по-прежнему ходит
    // через Lampa.Reguest — там важны пользовательские настройки прокси.
    // Тело задаётся либо `body` (уедет как json), либо `form` (как
    // application/x-www-form-urlencoded, чего требуют эндпоинты OAuth).
    // options: { url, method, headers, body, form, timeout, onDone, onFail }
    Core.request = function (options) {
        var xhr = new XMLHttpRequest();
        var headers = options.headers || {};

        xhr.open(options.method || 'GET', options.url, true);
        Object.keys(headers).forEach(function (name) {
            xhr.setRequestHeader(name, headers[name]);
        });
        xhr.timeout = options.timeout || 15000;

        function fail(status, body) {
            if (options.onFail) options.onFail(status, body);
        }

        xhr.onload = function () {
            var parsed = null;

            try {
                if (xhr.responseText) parsed = JSON.parse(xhr.responseText);
            } catch (e) {
                // Тело не json — для успешного ответа это нормально (204),
                // для ошибки разбирать всё равно нечего.
            }

            if (xhr.status >= 200 && xhr.status < 300) {
                if (options.onDone) options.onDone(parsed, xhr.status);
            } else {
                fail(xhr.status, parsed);
            }
        };

        xhr.onerror = function () { fail(0, null); };
        xhr.ontimeout = function () { fail(0, null); };

        xhr.send(encodeBody(options));

        return xhr;
    };

    window.LampaCore = Core;
})();

(function () {
    'use strict';

    var Core = window.LampaCore;

    // description подставляется на языке Lampa при запуске (startPlugin)
    var manifest = {
        type: 'other',
        version: '1.0.0',
        name: 'Simkl',
        description: 'Watch status from simkl.com on movie and show cards'
    };

    // --- Язык интерфейса --------------------------------------------------

    var TEXTS = {
        description: ['Статус просмотра с simkl.com на карточке фильма и сериала', 'Watch status from simkl.com on movie and show cards', 'Starea vizionării de pe simkl.com pe fișa filmului și a serialului'],
        list_watching: ['Смотрю', 'Watching', 'Urmăresc'],
        list_plantowatch: ['Буду смотреть', 'Plan to watch', 'De văzut'],
        list_completed: ['Просмотрено', 'Completed', 'Vizionat'],
        list_hold: ['Отложено', 'On hold', 'În așteptare'],
        list_dropped: ['Брошено', 'Dropped', 'Abandonat'],
        in_list: ['В списке', 'In a list', 'În listă'],
        type_shows: ['Сериалы', 'TV shows', 'Seriale'],
        type_anime: ['Аниме', 'Anime', 'Anime'],
        type_movies: ['Фильмы', 'Movies', 'Filme'],
        recs_tmdb: ['Рекомендации TMDB', 'TMDB recommendations', 'Recomandări TMDB'],
        recs_simkl: ['Рекомендации Simkl', 'Simkl recommendations', 'Recomandări Simkl'],
        no_client_id: ['Simkl: не задан client_id', 'Simkl: client_id is not set', 'Simkl: client_id nu este setat'],
        pin_open: ['Откройте', 'Open', 'Deschideți'],
        pin_enter: ['на телефоне или компьютере и введите код', 'on your phone or computer and enter the code', 'pe telefon sau calculator și introduceți codul'],
        pin_getting: ['Получаем код…', 'Getting the code…', 'Se obține codul…'],
        pin_title: ['Подключение Simkl', 'Connect Simkl', 'Conectare Simkl'],
        pin_no_code: ['Simkl не выдал код, попробуйте ещё раз', 'Simkl did not return a code, please try again', 'Simkl nu a trimis un cod, încercați din nou'],
        pin_direct: ['или сразу: ', 'or go directly to: ', 'sau direct: '],
        pin_waiting: ['Ждём подтверждения…', 'Waiting for confirmation…', 'Se așteaptă confirmarea…'],
        pin_expired: ['Код истёк — закройте окно и начните заново', 'The code has expired — close the window and start again', 'Codul a expirat — închideți fereastra și începeți din nou'],
        pin_bad_client: ['client_id не подходит: нужно приложение AUTH V2', 'Wrong client_id: an AUTH V2 app is required', 'client_id nepotrivit: este necesară o aplicație AUTH V2'],
        pin_failed: ['Не удалось получить код, проверьте client_id и сеть', 'Could not get a code, check client_id and the network', 'Nu s-a putut obține codul, verificați client_id și rețeaua'],
        connected_noty: ['Simkl: аккаунт подключён', 'Simkl: account connected', 'Simkl: cont conectat'],
        episodes_failed: ['Simkl: не удалось получить список серий', 'Simkl: could not load the episode list', 'Simkl: nu s-a putut încărca lista de episoade'],
        open_failed: ['Не удалось открыть Simkl', 'Could not open Simkl', 'Nu s-a putut deschide Simkl'],
        not_found_title: ['Simkl: тайтл не найден', 'Simkl: title not found', 'Simkl: titlul nu a fost găsit'],
        nothing_marked: ['Simkl: ничего не отмечено', 'Simkl: nothing was marked', 'Simkl: nu s-a marcat nimic'],
        mark_failed: ['Simkl: не удалось отметить', 'Simkl: could not mark as watched', 'Simkl: marcarea nu a reușit'],
        marked_upto: ['отмечено до {code}', 'marked up to {code}', 'marcat până la {code}'],
        marked_code: ['отмечено {code}', 'marked {code}', 'marcat {code}'],
        movie_marked: ['фильм отмечен просмотренным', 'movie marked as watched', 'filmul a fost marcat ca vizionat'],
        upto_episode: ['Просмотрено по серию', 'Watched up to episode', 'Vizionat până la episodul'],
        only_this: ['только эта серия', 'only this episode', 'doar acest episod'],
        will_mark: ['отметится {count}', 'will mark {count}', 'se vor marca {count}'],
        upto_season: ['Просмотрено по сезон', 'Watched up to season', 'Vizionat până la sezonul'],
        season_n: ['Сезон {n}', 'Season {n}', 'Sezonul {n}'],
        mark_episode: ['Отметить серию…', 'Mark an episode…', 'Marchează un episod…'],
        next_episode: ['следующая — {code}', 'next: {code}', 'următorul: {code}'],
        mark_season: ['Отметить сезон…', 'Mark a season…', 'Marchează un sezon…'],
        whole_show: ['Весь сериал просмотрен', 'Whole show watched', 'Tot serialul vizionat'],
        similar: ['Похожее', 'Similar', 'Similare'],
        similar_sub: ['рекомендации TMDB и Simkl', 'TMDB and Simkl recommendations', 'recomandări TMDB și Simkl'],
        open_on_simkl: ['Открыть на Simkl', 'Open on Simkl', 'Deschide pe Simkl'],
        unmark_movie: ['Убрать отметку о просмотре', 'Remove watched mark', 'Elimină marcajul de vizionat'],
        movie_watched: ['Фильм просмотрен', 'Movie watched', 'Film vizionat'],
        unmarked_movie: ['Simkl: отметка о просмотре снята', 'Simkl: watched mark removed', 'Simkl: marcajul vizionat a fost eliminat'],
        unmark_failed: ['Simkl: не удалось снять отметку', 'Simkl: could not remove the mark', 'Simkl: nu s-a putut elimina marcajul'],
        set_unwatched: ['Отметить непросмотренной', 'Mark as unwatched', 'Marchează ca nevizionat'],
        set_watched: ['Отметить просмотренной', 'Mark as watched', 'Marchează ca vizionat'],
        ts_remove_simkl: ['TorrServer и удалить из Simkl', 'TorrServer and remove from Simkl', 'TorrServer și elimină din Simkl'],
        ts_and_simkl: ['TorrServer и Simkl', 'TorrServer and Simkl', 'TorrServer și Simkl'],
        clear_season: ['Снять отметки с {n}-го сезона', 'Clear marks for season {n}', 'Șterge marcajele sezonului {n}'],
        clear_all: ['Снять отметки со всех серий', 'Clear marks for all episodes', 'Șterge marcajele tuturor episoadelor'],
        ts_no_answer: ['TorrServer не ответил', 'TorrServer did not respond', 'TorrServer nu a răspuns'],
        season_cleared: ['Отметки {n}-го сезона сняты', 'Season {n} marks cleared', 'Marcajele sezonului {n} au fost șterse'],
        torrent_episodes: ['серии раздачи', 'torrent episodes', 'episoadele din torrent'],
        mark_removed: ['Simkl: {what} — отметка снята', 'Simkl: {what} — mark removed', 'Simkl: {what} — marcaj eliminat'],
        status_failed: ['Simkl: не удалось изменить статус', 'Simkl: could not change the status', 'Simkl: nu s-a putut schimba starea'],
        removed_lists: ['Simkl: убрано из списков', 'Simkl: removed from lists', 'Simkl: eliminat din liste'],
        not_connected_noty: ['Simkl: аккаунт не подключён', 'Simkl: account not connected', 'Simkl: cont neconectat'],
        nothing_to_export: ['Simkl: в «Избранном» нечего выгружать', 'Simkl: nothing to export from Favorites', 'Simkl: nimic de exportat din Favorite'],
        all_exported: ['Simkl: всё из «Избранного» уже там', 'Simkl: everything from Favorites is already there', 'Simkl: totul din Favorite este deja acolo'],
        exported: ['из «Избранного» выгружено {n}', 'exported from Favorites: {n}', 'exportate din Favorite: {n}'],
        export_lost: ['не найдено в Simkl {n}', 'not found on Simkl: {n}', 'negăsite pe Simkl: {n}'],
        export_repaired: ['снова отмечено просмотренными {n}', 'marked as watched again: {n}', 'marcate din nou ca vizionate: {n}'],
        lists_failed: ['Simkl: не удалось получить списки Simkl', 'Simkl: could not load your Simkl lists', 'Simkl: nu s-au putut încărca listele Simkl'],
        no_sequels: ['Simkl: новых продолжений аниме нет', 'Simkl: no new anime sequels', 'Simkl: nu există continuări anime noi'],
        sequels_added: ['Simkl: продолжения аниме добавлены в «Смотрю» — {n}', 'Simkl: anime sequels added to Watching: {n}', 'Simkl: continuări anime adăugate în „Urmăresc”: {n}'],
        sequels_failed: ['Simkl: не удалось добавить продолжения аниме', 'Simkl: could not add anime sequels', 'Simkl: nu s-au putut adăuga continuările anime'],
        remove_q: ['Убрать из Simkl?', 'Remove from Simkl?', 'Eliminați din Simkl?'],
        remove: ['Убрать', 'Remove', 'Elimină'],
        remove_warn: ['Отметки просмотренных серий тоже сотрутся', 'Watched episode marks will be erased too', 'Se vor șterge și marcajele episoadelor vizionate'],
        cancel: ['Отмена', 'Cancel', 'Anulare'],
        remove_failed: ['Simkl: не удалось убрать', 'Simkl: could not remove', 'Simkl: eliminarea nu a reușit'],
        comments: ['Комментарии', 'Comments', 'Comentarii'],
        ms_searching: ['MyShows: ищем сериал…', 'MyShows: searching for the show…', 'MyShows: se caută serialul…'],
        ms_no_episodes: ['MyShows: у сериала нет серий', 'MyShows: the show has no episodes', 'MyShows: serialul nu are episoade'],
        about_show: ['О сериале', 'About the show', 'Despre serial'],
        pilot_best: ['лучшие комментарии к пилоту — {count}', 'top comments on the pilot: {count}', 'cele mai bune comentarii la pilot: {count}'],
        ms_title: ['Комментарии MyShows', 'MyShows comments', 'Comentarii MyShows'],
        about_suffix: ['о сериале', 'about the show', 'despre serial'],
        season_recap: ['Итоги сезона', 'Season recap', 'Bilanțul sezonului'],
        season_low: ['сезон {n}', 'season {n}', 'sezonul {n}'],
        ms_show_failed: ['MyShows: не удалось получить сериал', 'MyShows: could not load the show', 'MyShows: serialul nu a putut fi încărcat'],
        ms_not_found: ['MyShows: сериал не найден', 'MyShows: show not found', 'MyShows: serialul nu a fost găsit'],
        ms_loading: ['MyShows: загружаем комментарии…', 'MyShows: loading comments…', 'MyShows: se încarcă comentariile…'],
        load_failed: ['не удалось загрузить', 'could not load', 'nu s-a putut încărca'],
        no_comments: ['комментариев нет', 'no comments', 'niciun comentariu'],
        anonymous: ['аноним', 'anonymous', 'anonim'],
        fav_viewed: ['Просмотрено', 'Viewed', 'Vizionate'],
        fav_thrown: ['Брошено', 'Dropped', 'Abandonate'],
        fav_look: ['Смотрю', 'Watching', 'Urmăresc'],
        fav_wath: ['Позже', 'Later', 'Mai târziu'],
        fav_book: ['Закладки', 'Bookmarks', 'Semne de carte'],
        not_tmdb: ['не из TMDB', 'not from TMDB', 'nu este din TMDB'],
        on_simkl: ['в Simkl: {list}', 'on Simkl: {list}', 'în Simkl: {list}'],
        simkl_unknown: ['Simkl такого не знает', 'unknown to Simkl', 'necunoscut pe Simkl'],
        not_on_simkl: ['нет в Simkl', 'not on Simkl', 'nu este pe Simkl'],
        similar_to: ['Похожее на «{title}»', 'Similar to “{title}”', 'Similare cu „{title}”'],
        like: ['как {name}', 'like {name}', 'ca {name}'],
        quoted: ['«{title}»', '“{title}”', '„{title}”'],
        archive: ['Просмотрено и брошено', 'Completed and dropped', 'Vizionate și abandonate'],
        continue: ['Продолжить просмотр', 'Continue watching', 'Continuă vizionarea'],
        mismatch: ['Не совпадает с Simkl', 'Differs from Simkl', 'Diferă de Simkl'],
        progress: ['{watched} из {total}', '{watched} of {total}', '{watched} din {total}'],
        st_no_client: ['Не задан client_id', 'client_id is not set', 'client_id nu este setat'],
        st_connected: ['Подключён', 'Connected', 'Conectat'],
        st_disconnected: ['Не подключён', 'Not connected', 'Neconectat'],
        set_account: ['Аккаунт Simkl', 'Simkl account', 'Cont Simkl'],
        set_account_d: ['Подключение по коду на simkl.com/pin', 'Connect with a code at simkl.com/pin', 'Conectare cu un cod pe simkl.com/pin'],
        disconnected_noty: ['Simkl: аккаунт отключён', 'Simkl: account disconnected', 'Simkl: cont deconectat'],
        set_line: ['Статус под постером', 'Status under the poster', 'Starea sub poster'],
        set_line_d: ['Строка со списком, прогрессом по сериям и датой', 'A line with the list, episode progress and date', 'Un rând cu lista, progresul episoadelor și data'],
        set_button: ['Кнопка Simkl', 'Simkl button', 'Butonul Simkl'],
        set_button_d: ['Кнопка в ряду под постером: отметки о просмотре', 'Button in the row under the poster: watched marks', 'Buton în rândul de sub poster: marcaje de vizionare'],
        set_comments: ['Кнопка «Комментарии»', '“Comments” button', 'Butonul „Comentarii”'],
        set_comments_d: ['У сериалов: лучшие комментарии MyShows к сериям выбранного сезона', 'For shows: top MyShows comments (in Russian) on episodes of the chosen season', 'La seriale: cele mai bune comentarii MyShows (în rusă) la episoadele sezonului ales'],
        set_sync: ['Синхронизировать с Simkl', 'Sync with Simkl', 'Sincronizare cu Simkl'],
        set_sync_d: ['Выгрузить «Избранное», чего в Simkl ещё нет, и добавить в «Смотрю» продолжения досмотренных аниме. Само — раз в сутки', 'Export Favorites missing from Simkl and add sequels of finished anime to Watching. Runs automatically once a day', 'Exportă din Favorite ce lipsește în Simkl și adaugă în „Urmăresc” continuările anime-urilor terminate. Rulează automat o dată pe zi'],
        set_automark: ['Отмечать просмотренное', 'Mark as watched automatically', 'Marcare automată ca vizionat'],
        set_automark_d: ['Во встроенном плеере — когда просмотрено больше 90%, во внешнем — сразу при открытии', 'Built-in player: after more than 90% is watched; external player: as soon as it opens', 'Player încorporat: după ce s-a vizionat peste 90%; player extern: imediat ce se deschide']
    };

    var PLURALS = {
        episode: [['серия', 'серии', 'серий'], ['episode', 'episodes'], ['episod', 'episoade', 'de episoade']],

        episode_of: [['серии', 'серий', 'серий'], ['episode', 'episodes'], ['episod', 'episoade', 'de episoade']],
        comment: [['комментарий', 'комментария', 'комментариев'], ['comment', 'comments'], ['comentariu', 'comentarii', 'de comentarii']]
    };

    var LANGS = ['ru', 'en', 'ro'];

    function uiLang() {
        var code = String(Lampa.Storage.get('language', 'ru') || 'ru');

        if (code === 'ro') return 'ro';
        if (code === 'ru' || code === 'uk' || code === 'be') return 'ru';
        return 'en';
    }

    function t(key, params) {
        var row = TEXTS[key];
        if (!row) return key;

        var text = row[LANGS.indexOf(uiLang())];

        return params ? text.replace(/\{(\w+)\}/g, function (match, name) {
            return name in params ? params[name] : match;
        }) : text;
    }

    function plural(count, kind) {
        var lang = uiLang();
        var forms = PLURALS[kind][LANGS.indexOf(lang)];
        var n = count % 100;
        var index;

        if (lang !== 'ru') index = count === 1 ? 0 : 1;
        else if (n > 10 && n < 20) index = 2;
        else if (n % 10 === 1) index = 0;
        else if (n % 10 > 1 && n % 10 < 5) index = 1;
        else index = 2;

        if (lang === 'ro' && count >= 20) index = 2;

        return count + ' ' + forms[index];
    }

    function listName(status) {
        return t('list_' + status);
    }

    // Своё приложение регистрируется на https://simkl.com/settings/developer/.
    // Нужен ключ приложения AUTH V2: device-флоу отвечает на ключ старого
    // приложения 401 invalid_client. Redirect URI плагин не использует вовсе —
    // у типа «TV, devices & command line» его и не спрашивают, а у «Mobile,
    // desktop & browser apps» достаточно вписать адрес своей Lampa.
    var CLIENT_ID = '1745cc52f39858acd8c80bf1e0180ed23d58eca0337803f8dd5825f085a63835';

    var API = 'https://api.simkl.com';

    // Simkl требует эту пару в каждом запросе наравне с client_id
    var APP_NAME = 'lampa-simkl';
    var APP_VERSION = '1.0.0';

    // Без media:write не получится менять статус: незнакомый скоуп Simkl молча
    // понижает до чтения, и промах вылезет только на первой записи.
    var SCOPE = 'media:read media:write';

    // CORS на api.simkl.com открыт, так что ходим напрямую — прокси, без
    // которого не живёт интеграция с Trakt, здесь не нужен.

    // Категории родного «Избранного» и их пара в Simkl. «Нравится» и история
    // остаются чисто локальными: у Simkl нет статуса, который значил бы то же
    // самое. «Продолжение следует» — это «Смотрю» с досмотренным вышедшим.
    // Синхронизация односторонняя, Lampa → Simkl: списки Lampa плагин не
    // трогает, чтобы не переписать то, что человек собирал руками.
    var FAVORITE_MAP = {
        look: 'watching',
        viewed: 'completed',
        scheduled: 'plantowatch',
        continued: 'watching',
        wath: 'plantowatch',
        book: 'plantowatch',
        thrown: 'dropped'
    };

    var MENU_ID = 'lampa-simkl-menu';

    // Имя своего источника для Lampa.Api. Грид рисует родной category_full,
    // он берёт данные через Lampa.Api.list, а тот диспатчится по source.
    var SOURCE = 'simkl';

    // Панель — экран рядов, как родное «Избранное». Сверху «Продолжить
    // просмотр», за ним то, что ещё смотрят или собираются, — каруселями,
    // отдельно по сериалам, аниме и фильмам. Дальше рекомендации, а в самом
    // низу просмотренное и брошенное — плитками в одной карусели, каждая
    // открывает свой грид. Персональных рекомендаций у Simkl в API нет, поэтому они
    // собираются из рекомендаций к каждому просмотренному сериалу — у TMDB и
    // у самого Simkl.
    // Фильмы ниже сериалов и аниме — и в рядах, и в плитках
    var LIBRARY_TYPES = [
        { type: 'shows', title: 'type_shows' },
        { type: 'anime', title: 'type_anime' },
        { type: 'movies', title: 'type_movies' }
    ];

    // У фильма нет «Смотрю» и «Отложено»: он смотрится целиком
    var ACTIVE_STATUSES = {
        movies: ['plantowatch'],
        shows: ['watching', 'plantowatch', 'hold'],
        anime: ['watching', 'plantowatch', 'hold']
    };

    var ARCHIVE_STATUSES = ['completed', 'dropped'];

    var PANEL_RECS = [
        { url: 'recs_tmdb', title: 'recs_tmdb' },
        { url: 'recs_simkl', title: 'recs_simkl' }
    ];

    var TOKEN_KEY = 'simkl_token';
    var REFRESH_KEY = 'simkl_refresh';
    var EXPIRES_KEY = 'simkl_expires';
    var CACHE_KEY = 'simkl_status_cache';
    // Номер в ключе меняется, когда в карточке появляется новое поле: иначе
    // вечный кэш так и отдавал бы карточки без него
    var CARDS_KEY = 'simkl_cards_v2';
    var ANIME_TMDB_KEY = 'simkl_anime_tmdb';
    var PARTS_KEY = 'simkl_anime_parts';
    var RECS_KEY = 'simkl_recs';
    var LAUNCHES_KEY = 'simkl_launches';
    var AUTOMARK_KEY = 'simkl_automark';
    var EXPORT_KEY = 'simkl_export_at';
    var SEQUELS_KEY = 'simkl_sequels_planned';
    var NOT_FOUND_KEY = 'simkl_not_found';
    var TORRENTS_KEY = 'simkl_torrents';
    var LINE_KEY = 'simkl_card_line';
    var BUTTON_KEY = 'simkl_card_button';
    var COMMENTS_KEY = 'simkl_card_comments';

    // Статус меняют и на самом simkl.com, поэтому кэш живёт недолго: он
    // спасает от повторного запроса при переходах туда-сюда по карточкам,
    // а не заменяет источник правды.
    var CACHE_TTL = 10 * 60 * 1000;

    var ICON = '<svg viewBox="0 0 24 24" fill="currentColor">' +
        '<path d="M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20zm-1.1 14.3-4-4 1.6-1.6 2.4 2.4 5.2-5.2 1.6 1.6-6.8 6.8z"></path>' +
        '</svg>';

    // Иконки кнопки на карточке: подпись у второстепенных кнопок Lampa
    // прячет, так что состояние видно только по ним. Просмотрено — круг с
    // галочкой, как ICON; не смотрели — пустое кольцо; сериал начат, но не
    // досмотрен — кольцо, залитое наполовину.
    var BUTTON_ICONS = {
        watched: ICON,
        none: '<svg viewBox="0 0 24 24" fill="currentColor" fill-rule="evenodd">' +
            '<path d="M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20zm0 2a8 8 0 1 1 0 16 8 8 0 0 1 0-16z"></path>' +
            '</svg>',
        started: '<svg viewBox="0 0 24 24" fill="currentColor" fill-rule="evenodd">' +
            '<path d="M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20zm0 2a8 8 0 1 1 0 16 8 8 0 0 1 0-16z"></path>' +
            '<path d="M12 6a6 6 0 0 0 0 12z"></path>' +
            '</svg>'
    };

    // Подпись метки на постере Lampa режет до 5em, и «Просмотрено» выходит
    // «Просмот…», хотя место до рейтинга есть. Даём ей всё до рейтинга:
    // он справа внизу, шириной около 4em в единицах метки
    var STYLES = `
        .card__marker { max-width: calc(100% - 4.6em); box-sizing: border-box; }
        .card__marker > span { max-width: none; min-width: 0; }
        .full-start-new__details.simkl-status-line { display: flex; align-items: center; }
        .simkl-status-line .simkl-icon { width: 1.1em; height: 1.1em; margin-right: 0.4em; flex-shrink: 0; }
        .simkl-status-line .simkl-icon svg { width: 100%; height: 100%; display: block; }
        .simkl-pin { padding: 1.4em; text-align: center; }
        .simkl-pin__code {
            font-size: 2.4em; font-weight: 700; letter-spacing: 0.15em;
            margin: 0.4em 0 0.6em; word-break: break-all;
        }
        .simkl-pin__hint { opacity: 0.75; line-height: 1.5; }
        .simkl-pin__link { margin-top: 0.8em; opacity: 0.75; word-break: break-all; }
        .simkl-pin__link a { color: inherit; }
        .simkl-pin__state { margin-top: 1em; opacity: 0.6; }
        #lampa-simkl-menu .menu__ico svg { width: 100%; height: 100%; }
        /* Вместо года в карточке стоит своя подпись. В одну строку не влезает
           «как «Мастер на все руки Сайга» +2» из рекомендаций, поэтому даём
           две, а дальше многоточие — чтобы ряд всё же не разъезжался. */
        .simkl-card .card__age {
            display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2;
            white-space: normal; overflow: hidden; text-overflow: ellipsis;
        }
        /* Lampa запрещает выделение на всём приложении — она про пульт. Но код
           и ссылку с мышью хочется скопировать, так что здесь возвращаем. */
        .simkl-pin__code, .simkl-pin__link {
            -webkit-user-select: text; -moz-user-select: text; -ms-user-select: text; user-select: text;
            -webkit-touch-callout: default; cursor: text;
        }
        .simkl-comments { padding: 0 0.3em 1em; }
        .simkl-comments__episode {
            font-size: 1.3em; font-weight: 600; margin: 1.4em 0 0.5em;
        }
        .simkl-comments__episode:first-child { margin-top: 0.2em; }
        .simkl-comments__count { font-weight: 400; opacity: 0.6; font-size: 0.75em; }
        .simkl-comments__empty { opacity: 0.6; margin-bottom: 0.6em; }
        .simkl-comment {
            padding: 0.7em 0.9em; margin-bottom: 0.5em; border-radius: 0.6em;
            background: rgba(255, 255, 255, 0.06);
        }
        .simkl-comment.focus { background: rgba(255, 255, 255, 0.18); }
        .simkl-comment__meta { opacity: 0.6; font-size: 0.85em; margin-bottom: 0.3em; }
        .simkl-comment__text { line-height: 1.45; white-space: pre-wrap; word-break: break-word; }
        .simkl-comment__text a { color: inherit; }
    `;

    // Карточки живут в памяти и в Storage: при возврате на уже открытый фильм
    // строка статуса рисуется сразу, без мигания.
    var cache = {};
    // Одна и та же карточка может дорисоваться дважды — второй запрос ждёт
    // первого вместо того, чтобы уйти в сеть следом.
    var inflight = {};

    function token() {
        return Core.stored(TOKEN_KEY, '');
    }

    function configured() {
        return !!CLIENT_ID;
    }

    function cacheKey(method, id) {
        return method + ':' + id;
    }

    function loadCache() {
        try {
            var saved = Lampa.Storage.get(CACHE_KEY, '{}') || {};

            Object.keys(saved).forEach(function (key) {
                if (saved[key] && Date.now() - saved[key].at < CACHE_TTL) cache[key] = saved[key];
            });
        } catch (e) {
            console.error('Simkl: не удалось прочитать кэш', e);
        }
    }

    function persistCache() {
        try {
            Lampa.Storage.set(CACHE_KEY, cache);
        } catch (e) {
            console.error('Simkl: не удалось записать кэш', e);
        }
    }

    function dropCache(key) {
        delete cache[key];
        persistCache();
    }

    function clearCache() {
        cache = {};
        persistCache();
    }

    // client_id, app-name и app-version Simkl ждёт в строке запроса у каждого
    // эндпоинта, включая те, что не требуют токена.
    function withParams(path) {
        return API + path + (path.indexOf('?') === -1 ? '?' : '&') +
            'client_id=' + encodeURIComponent(CLIENT_ID) +
            '&app-name=' + encodeURIComponent(APP_NAME) +
            '&app-version=' + encodeURIComponent(APP_VERSION);
    }

    function send(options, may_retry) {
        var headers = { 'Content-Type': options.form ? 'application/x-www-form-urlencoded' : 'application/json' };
        if (options.auth) headers.Authorization = 'Bearer ' + token();

        return Core.request({
            url: withParams(options.path),
            method: options.method || 'GET',
            headers: headers,
            body: options.body,
            form: options.form,
            onDone: options.onDone,
            onFail: function (status, body) {
                // Токен живёт неделю, так что 401 — это чаще всего «протух»,
                // а не «отозвали». Обновляемся и повторяем ровно один раз.
                if (options.auth && status === 401 && may_retry) {
                    return renewToken(function (ok) {
                        if (ok) send(options, false);
                        else failed(options, status, body);
                    });
                }

                // После неудачного обновления держаться за токен бессмысленно:
                // честнее показать, что аккаунт отключён, чем сыпать ошибками
                // на каждой карточке.
                if (options.auth && (status === 401 || status === 403)) forgetToken();

                failed(options, status, body);
            }
        });
    }

    function failed(options, status, body) {
        console.error('Simkl: запрос', options.path, 'вернул', status, body);
        if (options.onFail) options.onFail(status, body);
    }

    // options: { path, method, body, form, auth, onDone, onFail }
    function api(options) {
        if (!options.auth) return send(options, false);

        if (!token()) {
            failed(options, 401, null);
            return null;
        }

        // Протухший токен видно по сохранённому сроку — меняем его заранее,
        // не тратя запрос на заведомый 401.
        if (!expired()) return send(options, true);

        renewToken(function (ok) {
            if (ok) send(options, false);
            else failed(options, 401, null);
        });

        return null;
    }

    function forgetToken() {
        Lampa.Storage.set(TOKEN_KEY, '');
        Lampa.Storage.set(REFRESH_KEY, '');
        Lampa.Storage.set(EXPIRES_KEY, 0);
        clearCache();
    }

    function saveTokens(data) {
        Lampa.Storage.set(TOKEN_KEY, data.access_token);
        // Обновление не ротирует refresh: в ответе приходит тот же самый,
        // и его собственный срок просто сдвигается вперёд.
        if (data.refresh_token) Lampa.Storage.set(REFRESH_KEY, data.refresh_token);

        // Минута запаса, чтобы не отправить запрос ровно в момент истечения
        var life = (Number(data.expires_in) || 0) * 1000;
        Lampa.Storage.set(EXPIRES_KEY, life ? Date.now() + life - 60000 : 0);
    }

    function expired() {
        var at = Number(Lampa.Storage.get(EXPIRES_KEY, 0)) || 0;
        return at > 0 && Date.now() >= at;
    }

    // Два параллельных обновления отрезали бы друг друга: каждое выдаёт новый
    // access_token и тут же хоронит предыдущий. Поэтому обновление одно, а
    // остальные ждут его результата.
    var renewing = null;

    function renewToken(callback) {
        var refresh = Core.stored(REFRESH_KEY, '');

        if (!refresh) {
            forgetToken();
            return callback(false);
        }

        if (renewing) return renewing.push(callback);
        renewing = [callback];

        function finish(ok) {
            var waiting = renewing;
            renewing = null;
            waiting.forEach(function (fn) { fn(ok); });
        }

        send({
            path: '/oauth2/token',
            method: 'POST',
            form: { grant_type: 'refresh_token', client_id: CLIENT_ID, refresh_token: refresh },
            onDone: function (data) {
                if (data && data.access_token) {
                    saveTokens(data);
                    finish(true);
                } else {
                    forgetToken();
                    finish(false);
                }
            },
            onFail: function () {
                forgetToken();
                finish(false);
            }
        }, false);
    }

    // --- Авторизация по коду (device flow) --------------------------------

    // Флоу для устройств без клавиатуры: показываем короткий код, человек
    // подтверждает его на simkl.com/pin с телефона, а мы всё это время
    // опрашиваем Simkl и получаем токен уже без участия пульта.
    function startPinAuth(onSuccess) {
        if (!configured()) return Lampa.Noty.show(t('no_client_id'));

        var back = Lampa.Controller.enabled().name;
        var closed = false;

        var html = $(
            '<div class="simkl-pin">' +
            '<div class="simkl-pin__hint">' + t('pin_open') + ' <b>simkl.com/pin</b> ' + t('pin_enter') + '</div>' +
            '<div class="simkl-pin__code">…</div>' +
            '<div class="simkl-pin__link"></div>' +
            '<div class="simkl-pin__state">' + t('pin_getting') + '</div>' +
            '</div>'
        );

        function state(text) {
            html.find('.simkl-pin__state').text(text);
        }

        function close() {
            closed = true;
            Lampa.Modal.close();
            Lampa.Controller.toggle(back);
        }

        Lampa.Modal.open({
            title: t('pin_title'),
            html: html,
            size: 'medium',
            onBack: close
        });

        api({
            path: '/oauth2/device',
            method: 'POST',
            form: { client_id: CLIENT_ID, scope: SCOPE },
            onDone: function (data) {
                if (closed) return;

                if (!data || !data.user_code) {
                    return state(t('pin_no_code'));
                }

                // Код показываем ровно как пришёл, вместе с дефисом: он часть
                // формата. Ссылку с уже подставленным кодом даём рядом — по ней
                // ничего вводить не придётся.
                html.find('.simkl-pin__code').text(data.user_code);

                if (data.verification_uri_complete) {
                    html.find('.simkl-pin__link')
                        .append($('<span></span>').text(t('pin_direct')))
                        .append($('<a target="_blank"></a>')
                            .attr('href', data.verification_uri_complete)
                            .text(data.verification_uri_complete));
                }
                state(t('pin_waiting'));

                var deadline = Date.now() + (data.expires_in || 900) * 1000;
                var interval = Math.max(data.interval || 5, 5) * 1000;

                (function poll() {
                    if (closed) return;

                    // Отказ Simkl никак не помечает — при нажатии «нет» до
                    // самого конца приходит authorization_pending. Свой срок
                    // здесь единственное, что завершает цикл.
                    if (Date.now() > deadline) {
                        return state(t('pin_expired'));
                    }

                    api({
                        path: '/oauth2/token',
                        method: 'POST',
                        form: {
                            grant_type: 'urn:ietf:params:oauth:grant-type:device_code',
                            client_id: CLIENT_ID,
                            device_code: data.device_code
                        },
                        onDone: function (answer) {
                            if (closed) return;

                            if (answer && answer.access_token) {
                                saveTokens(answer);
                                clearCache();
                                close();
                                Lampa.Noty.show(t('connected_noty'));
                                if (onSuccess) onSuccess();
                                setTimeout(function () {
                                    exportFavorites(false, function () { syncSequels(false); });
                                }, 3000);
                                return;
                            }

                            setTimeout(poll, interval);
                        },
                        onFail: function (status, answer) {
                            if (closed) return;

                            var error = answer && answer.error;

                            if (error === 'expired_token') {
                                return state(t('pin_expired'));
                            }

                            // Чужой или V1-ключ: опрос этого не исправит
                            if (error === 'invalid_client') {
                                return state(t('pin_bad_client'));
                            }

                            // Опрос слишком частый. Ждать обязательно: неудачная
                            // попытка сама перезапускает окно, так что повтор
                            // без паузы держал бы нас в отказе до истечения кода.
                            if (error === 'slow_down') interval += 5000;

                            setTimeout(poll, interval);
                        }
                    });
                })();
            },
            onFail: function (status, answer) {
                if (closed) return;

                // Ключ старого приложения сюда не пускают, и это самая
                // вероятная причина отказа при первой настройке.
                if (answer && answer.error === 'invalid_client') {
                    return state(t('pin_bad_client'));
                }

                state(t('pin_failed'));
            }
        });
    }

    // --- Статус карточки -------------------------------------------------

    // Simkl отличает сериалы от фильмов на своей стороне, но tmdb-id в этих
    // двух каталогах нумеруются независимо — без type он найдёт не то кино.
    function simklType(method) {
        return method === 'tv' ? 'show' : 'movie';
    }

    function fetchStatus(method, id, callback) {
        var key = cacheKey(method, id);
        var hit = cache[key];

        if (hit && Date.now() - hit.at < CACHE_TTL) return callback(hit.status);

        if (inflight[key]) return inflight[key].push(callback);
        inflight[key] = [callback];

        function done(status) {
            cache[key] = { at: Date.now(), status: status };
            persistCache();
            statusMark(method, id, status);

            var waiting = inflight[key] || [];
            delete inflight[key];
            waiting.forEach(function (fn) { fn(status); });
        }

        api({
            path: '/sync/watched?extended=counters',
            method: 'POST',
            auth: true,
            body: [{ tmdb: Number(id), type: simklType(method) }],
            onDone: function (data) {
                withParts(method, id, Array.isArray(data) ? data[0] : null, function (answer) {
                    // result бывает трёх видов: true — лежит в списке, false —
                    // Simkl знает тайтл, но у человека его нет, 'not_found' —
                    // тайтла нет и в самом Simkl. Последние два для нас одно и
                    // то же. В Storage кладём без разбивки по сериям: у
                    // собранного аниме она на сотни записей.
                    if (!answer || answer.result !== true) return done(null);

                    done({
                        result: true,
                        list: answer.list,
                        last_watched_at: answer.last_watched_at,
                        episodes_watched: answer.episodes_watched,
                        episodes_aired: answer.episodes_aired,
                        episodes_total: answer.episodes_total,
                        // Только у аниме, собранного из частей
                        merged: !!answer.merged,
                        last_code: answer.last_code
                    });
                });
            },
            onFail: function () {
                // Ошибку не кэшируем: следующая карточка попробует снова
                var waiting = inflight[key] || [];
                delete inflight[key];
                waiting.forEach(function (fn) { fn(null); });
            }
        });
    }

    // Разбивка по сериям нужна только когда открыли меню, и в Storage её не
    // кладём: у длинного сериала это сотни записей на тайтл.
    var episodes_cache = {};

    function fetchEpisodes(ctx, callback) {
        var key = cacheKey(ctx.method, ctx.card.id);

        if (episodes_cache[key]) return callback(episodes_cache[key]);

        api({
            path: '/sync/watched?extended=episodes,counters',
            method: 'POST',
            auth: true,
            body: [{ tmdb: Number(ctx.card.id), type: simklType(ctx.method) }],
            onDone: function (data) {
                withParts(ctx.method, ctx.card.id, Array.isArray(data) ? data[0] : null, function (answer) {
                    var status = answer && answer.result !== 'not_found' ? answer : null;

                    if (status) episodes_cache[key] = status;
                    callback(status);
                });
            },
            onFail: function () {
                Lampa.Noty.show(t('episodes_failed'));
            }
        });
    }

    function invalidate(method, id) {
        var key = cacheKey(method, id);

        dropCache(key);
        delete episodes_cache[key];

        // Отметка сдвигает «Продолжить просмотр», смена статуса — «Буду смотреть»,
        // так что собранные разделы после любой записи уже неверны
        entries_cache = {};
        library_cache = null;
    }

    // toLocaleDateString на части телевизоров отдаёт американский формат
    // независимо от локали, поэтому собираем дату руками.
    function formatDate(iso) {
        // У «Буду смотреть» даты просмотра нет, и Simkl отдаёт null, а
        // new Date(null) — это не ошибка, а 01.01.1970
        if (!iso) return '';

        var date = new Date(iso);
        if (isNaN(date.getTime())) return '';

        function pad(value) { return value < 10 ? '0' + value : String(value); }

        return pad(date.getDate()) + '.' + pad(date.getMonth() + 1) + '.' + date.getFullYear();
    }

    function statusParts(status, method) {
        var parts = [status.list ? listName(status.list) : t('in_list')];

        if (method === 'tv' && typeof status.episodes_watched === 'number') {
            var total = status.episodes_aired || status.episodes_total;

            if (total) {
                parts.push(t('progress', { watched: status.episodes_watched, total: plural(total, 'episode_of') }));
            }
        }

        var watched = formatDate(status.last_watched_at);
        if (watched) parts.push(watched);

        return parts;
    }

    function renderLine(ctx, status) {
        if (!status || !Lampa.Storage.get(LINE_KEY, true)) {
            ctx.render.find('.simkl-status-line').remove();
            return;
        }

        var parts = statusParts(status, ctx.method).map(function (part) {
            return '<span>' + part + '</span>';
        });

        Core.cardDetails(ctx, 'simkl-status-line',
            '<span class="simkl-icon">' + ICON + '</span>' +
            parts.join('<span class="full-start-new__split">●</span>'));
    }

    // Фильм — просмотрен или нет. Сериал — ещё и начат: просмотрен он, когда
    // в «Просмотрено» или отмечены все вышедшие серии, а начат — когда
    // отмечена хоть одна.
    function watchState(status, method) {
        if (!status) return 'none';
        if (method !== 'tv') return movieWatched(status) ? 'watched' : 'none';

        var watched = status.episodes_watched || 0;
        var aired = status.episodes_aired || status.episodes_total || 0;

        if (status.list === 'completed' || (aired && watched >= aired)) return 'watched';
        return watched > 0 ? 'started' : 'none';
    }

    function renderButton(ctx, status) {
        var button = ctx.render.find('.simkl-status-button');
        if (!button.length) return;

        var state = watchState(status, ctx.method);

        if (button.attr('data-state') !== state) {
            button.attr('data-state', state);
            button.find('svg').replaceWith(BUTTON_ICONS[state]);
        }

        button.find('span').text(status ? (status.list ? listName(status.list) : t('in_list')) : 'Simkl');
    }

    function refresh(ctx) {
        if (!token()) {
            renderLine(ctx, null);
            renderButton(ctx, null);
            return;
        }

        fetchStatus(ctx.method, ctx.card.id, function (status) {
            // Пока ходили в сеть, человек мог уйти на другую карточку —
            // рисовать в её разметку чужой статус нельзя. А мог и вернуться на
            // эту: тогда рисуем в открытую сейчас, а не в ту, что была при
            // запросе, — автоотметка запрашивает статус и вовсе без карточки.
            var current = Core.currentCard();
            if (!current || String(current.card.id) !== String(ctx.card.id)) return;

            renderLine(current, status);
            renderButton(current, status);
        });
    }

    // --- Аниме из нескольких частей ----------------------------------------

    // Simkl, как MyAnimeList, режет аниме на части: «Атака титанов» у него —
    // шесть отдельных тайтлов, «Slay the Gods» — два. В TMDB это один сериал с
    // сезонами, карточка в Lampa тоже одна, а /sync/watched по её tmdb-id
    // отдаёт только первую часть. Поэтому части собираются в один сериал: по
    // связям первой части находим остальные, по каталогу — их серии, по
    // /sync/watched с simkl-id — отметки.
    //
    // Отмечаем тоже по частям, их собственной нумерацией (конверт anime[]).
    // Путь через use_tvdb_anime_seasons не годится: у «Slay the Gods 2» Simkl
    // проставил сериям те же координаты S1E1…, что и у первой части, и
    // вторая часть уезжала бы в первую.

    // Состав частей меняется, только когда анонсируют продолжение, — неделя.
    // Серии части добавляются, пока она выходит, — сутки.
    var PARTS_TTL = 7 * 24 * 60 * 60 * 1000;
    var PART_EPISODES_TTL = 24 * 60 * 60 * 1000;

    // tmdb → { at, parts }: simkl-id частей по порядку или false, если это не
    // аниме или часть одна — тогда обычный путь справляется сам
    var parts_map = {};
    var part_episodes = {};

    function loadParts() {
        try {
            parts_map = Lampa.Storage.get(PARTS_KEY, '{}') || {};
        } catch (e) {
            console.error('Simkl: не удалось прочитать части аниме', e);
        }
    }

    function persistParts() {
        try {
            Lampa.Storage.set(PARTS_KEY, parts_map);
        } catch (e) {
            console.error('Simkl: не удалось записать части аниме', e);
        }
    }

    // Из связей берём только продолжение того же сериала: сиквел или приквел
    // в формате сериала. Спешлы, полнометражки, спин-оффы и «альтернативные
    // версии» — отдельные тайтлы.
    function sameShow(rel, own, tmdb) {
        var kind = String(rel.relation_type || '');
        var ids = rel.ids || {};

        if (kind !== 'sequel' && kind !== 'prequel' && kind.indexOf('season') !== 0) return false;
        if (rel.anime_type !== 'tv' && rel.anime_type !== 'ona') return false;

        // У финального сезона «Атаки титанов» tmdb-id свой, а TVDB общий с
        // остальными частями, так что общий TVDB перевешивает
        if (ids.tvdb && own.tvdb) return String(ids.tvdb) === String(own.tvdb);

        return !ids.tmdb || Number(ids.tmdb) === Number(tmdb);
    }

    // Часть аниме, чей состав уже известен, — это сериал TMDB целиком. Свой
    // tmdb-id у части бывает, но не тот: у финального сезона «Атаки титанов»
    // он 313599, и карточки по нему TMDB не отдаёт — запись в ряду считалась
    // бы, а не рисовалась.
    function partsBase(simkl) {
        var id = Number(simkl);
        var found = 0;

        Object.keys(parts_map).some(function (tmdb) {
            var parts = parts_map[tmdb] && parts_map[tmdb].parts;
            if (parts && parts.indexOf(id) !== -1) found = Number(tmdb);
            return !!found;
        });

        return found;
    }

    function animeParts(tmdb, base, done) {
        var hit = parts_map[tmdb];
        if (hit && Date.now() - hit.at < PARTS_TTL) return done(hit.parts || null);

        api({
            path: '/anime/' + encodeURIComponent(base) + '?extended=full',
            auth: true,
            onDone: function (data) {
                var parts = false;

                // На обычный сериал /anime/{id} отвечает его же карточкой без
                // anime_type — по этому их и различаем
                if (data && data.anime_type) {
                    parts = [Number(base)];

                    (data.relations || []).forEach(function (rel) {
                        var id = rel.ids && Number(rel.ids.simkl);

                        if (id && parts.indexOf(id) === -1 && sameShow(rel, data.ids || {}, tmdb)) {
                            parts.push(id);
                        }
                    });

                    if (parts.length < 2) parts = false;
                }

                parts_map[tmdb] = { at: Date.now(), parts: parts };
                persistParts();
                done(parts || null);
            },
            onFail: function () { done(null); }
        });
    }

    function fetchPartEpisodes(id, done) {
        var hit = part_episodes[id];
        if (hit && Date.now() - hit.at < PART_EPISODES_TTL) return done(hit.list);

        api({
            path: '/anime/episodes/' + encodeURIComponent(id),
            auth: true,
            onDone: function (data) {
                // Спешлы идут отдельной строкой, в нумерацию сезонов не входят
                var list = (Array.isArray(data) ? data : []).filter(function (episode) {
                    return episode && episode.type === 'episode';
                });

                part_episodes[id] = { at: Date.now(), list: list };
                done(list);
            },
            onFail: function () { done([]); }
        });
    }

    // Координаты TVDB годятся, только если они есть у каждой серии и не
    // пересекаются между частями. У «Slay the Gods» обе части размечены как
    // S1E1…S1E15 — тогда сезон считаем по порядку частей: так их нумерует и
    // TMDB.
    function tvdbUsable(ordered, catalogs) {
        var seen = {};

        return ordered.every(function (id) {
            return catalogs[id].every(function (episode) {
                if (!episode.tvdb || !episode.tvdb.season) return false;

                var key = episode.tvdb.season + ':' + episode.tvdb.episode;
                if (seen[key]) return false;

                seen[key] = true;
                return true;
            });
        });
    }

    // Статус сериала целиком. Если хоть одна часть в «Смотрю», сериал
    // смотрят, даже когда прошлые части закрыты; «Просмотрено» — только если
    // ничего другого нет.
    var PARTS_LIST_ORDER = ['watching', 'plantowatch', 'dropped', 'completed'];

    function assemble(parts, catalogs, answers) {
        var by_part = {};

        answers.forEach(function (answer) {
            if (answer && answer.simkl) by_part[answer.simkl] = answer;
        });

        var ordered = parts.filter(function (id) {
            return (catalogs[id] || []).length;
        }).sort(function (a, b) {
            return (Date.parse(catalogs[a][0].date) || 0) - (Date.parse(catalogs[b][0].date) || 0);
        });

        var use_tvdb = tvdbUsable(ordered, catalogs);
        var seasons = {};
        var present = [];
        var last_watched_at = null;

        ordered.forEach(function (id, index) {
            var answer = by_part[id];
            var watched = {};

            if (answer && answer.result === true) {
                present.push(answer.list);

                if (answer.last_watched_at && (!last_watched_at || answer.last_watched_at > last_watched_at)) {
                    last_watched_at = answer.last_watched_at;
                }
            }

            // Отметки приходят в нумерации части, там же, где и каталог
            ((answer && answer.seasons) || []).forEach(function (season) {
                (season.episodes || []).forEach(function (episode) {
                    if (episode.watched) watched[episode.number] = true;
                });
            });

            catalogs[id].forEach(function (episode) {
                var season = use_tvdb ? episode.tvdb.season : index + 1;

                (seasons[season] = seasons[season] || []).push({
                    number: use_tvdb ? episode.tvdb.episode : episode.episode,
                    aired: !!episode.aired,
                    watched: !!watched[episode.episode],
                    part: id,
                    local: episode.episode
                });
            });
        });

        var list = PARTS_LIST_ORDER.filter(function (status) {
            return present.indexOf(status) !== -1;
        })[0] || null;

        var merged = {
            result: list ? true : false,
            list: list,
            last_watched_at: last_watched_at,
            episodes_watched: 0,
            episodes_aired: 0,
            episodes_total: 0,
            seasons: [],
            merged: true,
            // Где остановился — самая дальняя отмеченная серия сериала целиком
            last_code: ''
        };

        Object.keys(seasons).map(Number).sort(function (a, b) { return a - b; }).forEach(function (number) {
            var episodes = seasons[number].sort(function (a, b) { return a.number - b.number; });

            episodes.forEach(function (episode) {
                merged.episodes_total++;
                if (episode.aired) merged.episodes_aired++;

                if (episode.watched) {
                    merged.episodes_watched++;
                    merged.last_code = episodeCode({ season: number, episode: episode.number });
                }
            });

            merged.seasons.push({ number: number, episodes: episodes });
        });

        return merged;
    }

    function mergedShow(parts, done) {
        var catalogs = {};
        var answers = null;
        var waiting = parts.length + 1;

        function step() {
            if (--waiting) return;
            done(assemble(parts, catalogs, answers));
        }

        parts.forEach(function (id) {
            fetchPartEpisodes(id, function (list) {
                catalogs[id] = list;
                step();
            });
        });

        api({
            path: '/sync/watched?extended=episodes,counters',
            method: 'POST',
            auth: true,
            body: parts.map(function (id) { return { simkl: id }; }),
            onDone: function (data) {
                answers = Array.isArray(data) ? data : [];
                step();
            },
            onFail: function () {
                answers = [];
                step();
            }
        });
    }

    // Ответ /sync/watched по tmdb-id сериала, а если это аниме из нескольких
    // частей — сериал, собранный из всех частей. Первая часть может и не быть
    // в списках, когда смотрят вторую, поэтому части ищем при любом ответе,
    // где Simkl узнал тайтл.
    function withParts(method, tmdb, answer, done) {
        if (method !== 'tv' || !answer || !answer.simkl) return done(answer);

        animeParts(tmdb, answer.simkl, function (parts) {
            if (!parts) return done(answer);
            mergedShow(parts, done);
        });
    }

    // --- Запись в Simkl ---------------------------------------------------

    // Simkl ищет тайтл по всем переданным полям сразу, поэтому отдаём и
    // название с годом, а не только tmdb-id: так меньше шансов промахнуться.
    function mediaBody(card, method, extra) {
        var item = { title: Core.cardTitle(card), ids: { tmdb: Number(card.id) } };
        var year = Core.cardYear(card);
        var body = {};

        if (year) item.year = year;
        if (extra) Object.keys(extra).forEach(function (name) { item[name] = extra[name]; });

        body[method === 'tv' ? 'shows' : 'movies'] = [item];
        return body;
    }

    function openOnSimkl(ctx) {
        // Ссылка обратно на Simkl — требование их правил использования API.
        // Simkl-id мы не знаем, но их redirect переводит tmdb-id в нужную
        // страницу сам. type обязателен: в TMDB фильмы и сериалы нумеруются
        // независимо, и без него redirect выберет не тот каталог.
        var url = withParams('/redirect?to=Simkl&tmdb=' + encodeURIComponent(ctx.card.id) +
            '&type=' + (ctx.method === 'tv' ? 'tv' : 'movie'));

        if (!window.open(url, '_blank')) Lampa.Noty.show(t('open_failed'));
    }

    // Simkl отвечает успехом и тогда, когда не нашёл тайтл, так что ответ
    // приходится разбирать. По счётчикам added судить нельзя: они считают
    // изменения, и у повторной отметки уже отмеченного там честные нули.
    // Настоящий отказ виден только в not_found.
    function rejected(data) {
        var missing = (data && data.not_found) || {};

        return ['movies', 'shows', 'anime', 'episodes'].some(function (kind) {
            return (missing[kind] || []).length > 0;
        });
    }

    // Отметка о просмотре — это событие, а не членство в списке, поэтому идёт
    // в /sync/history. Форма тела задаёт глубину: status без seasons — весь
    // сериал, seasons с episodes — перечисленные серии.
    // body — готовое тело запроса, когда оно не про сериал по tmdb-id целиком,
    // а про отдельные части аниме.
    function sendHistory(ctx, extra, done_text, body) {
        // Поштучно шлём только непросмотренные серии, так что ноль в
        // added.episodes здесь — это отказ, а не «уже было отмечено»
        var expects_episodes = !!(extra && extra.seasons) || !!(body && body.anime);

        api({
            path: '/sync/history',
            method: 'POST',
            auth: true,
            body: body || mediaBody(ctx.card, ctx.method, extra),
            onDone: function (data) {
                if (rejected(data)) {
                    redrawMarks(card);
                    return Lampa.Noty.show(t('not_found_title'));
                }

                if (expects_episodes && !(data && data.added && data.added.episodes)) {
                    return Lampa.Noty.show(t('nothing_marked'));
                }

                invalidate(ctx.method, ctx.card.id);
                Lampa.Noty.show('Simkl: ' + done_text);
                refresh(ctx);
            },
            onFail: function () {
                Lampa.Noty.show(t('mark_failed'));
            }
        });
    }

    function episodeCode(place) {
        function pad(value) { return value < 10 ? '0' + value : String(value); }

        // У аниме серии часто идут сквозной нумерацией, без сезонов
        if (place.season === undefined || place.season === null) return 'E' + pad(place.episode);

        return 'S' + pad(place.season) + 'E' + pad(place.episode);
    }

    // Вышедшие, но не отмеченные серии по порядку. Невышедшие в список не
    // попадают — посмотреть их нельзя, — просмотренные тоже: их и так видно.
    function unwatchedEpisodes(status) {
        var list = [];

        ((status && status.seasons) || []).forEach(function (season) {
            (season.episodes || []).forEach(function (episode) {
                if (episode.aired && !episode.watched) {
                    // part и local есть только у аниме, собранного из частей
                    list.push({
                        season: season.number,
                        episode: episode.number,
                        part: episode.part,
                        local: episode.local
                    });
                }
            });
        });

        return list;
    }

    // Выбранная серия отмечается вместе со всеми непросмотренными до неё:
    // досмотрел до S02E05 — значит, и всё раньше тоже. Уже отмеченные повторно
    // не шлём, иначе Simkl засчитал бы их пересмотром.
    //
    // У аниме из нескольких частей отмечаем каждую часть отдельно, её
    // собственной нумерацией: так серия попадает ровно туда, откуда её взяли,
    // и не зависит от того, как Simkl разметил части по сезонам TVDB.
    function markUpTo(ctx, unwatched, index) {
        var chosen = unwatched.slice(0, index + 1);
        var count = index + 1;
        var text = t('marked_upto', { code: episodeCode(unwatched[index]) }) +
            (count > 1 ? ' (' + plural(count, 'episode') + ')' : '');

        var groups = {};
        var order = [];
        var by_parts = !!chosen[0].part;

        chosen.forEach(function (place) {
            var key = by_parts ? place.part : place.season;

            if (!groups[key]) {
                groups[key] = [];
                order.push(key);
            }
            groups[key].push({ number: by_parts ? place.local : place.episode });
        });

        if (by_parts) {
            return sendHistory(ctx, null, text, {
                anime: order.map(function (part) {
                    return { ids: { simkl: part }, episodes: groups[part] };
                })
            });
        }

        sendHistory(ctx, {
            seasons: order.map(function (number) {
                return { number: number, episodes: groups[number] };
            })
        }, text);
    }

    function openUnwatchedMenu(ctx, unwatched, back) {
        Lampa.Select.show({
            title: t('upto_episode'),
            items: unwatched.map(function (place, index) {
                var count = index + 1;

                return {
                    title: episodeCode(place),
                    // Сразу видно, сколько уйдёт одним нажатием: промах на
                    // пульте иначе незаметно отметил бы полсезона
                    subtitle: count === 1
                        ? t('only_this')
                        : t('will_mark', { count: plural(count, 'episode') }),
                    index: index
                };
            }),
            onSelect: function (chosen) {
                Lampa.Controller.toggle(back);
                markUpTo(ctx, unwatched, chosen.index);
            },
            onBack: function () { Lampa.Controller.toggle(back); }
        });
    }

    // Сезон отмечается вместе со всеми предыдущими: досмотрел третий — значит,
    // и первые два тоже. В списке только сезоны, где есть вышедшие, но не
    // просмотренные серии. Анонсированный сезон без вышедших серий сюда не
    // попадает: Simkl на него отвечает успехом и молча ничего не отмечает.
    function openSeasonMenu(ctx, unwatched, back) {
        var last_index = {};

        unwatched.forEach(function (place, index) {
            last_index[place.season] = index;
        });

        var seasons = Object.keys(last_index).map(Number).sort(function (a, b) { return a - b; });

        Lampa.Select.show({
            title: t('upto_season'),
            items: seasons.map(function (number) {
                var count = last_index[number] + 1;

                return {
                    title: t('season_n', { n: number }),
                    subtitle: t('will_mark', { count: plural(count, 'episode') }),
                    index: last_index[number]
                };
            }),
            onSelect: function (chosen) {
                Lampa.Controller.toggle(back);
                markUpTo(ctx, unwatched, chosen.index);
            },
            onBack: function () { Lampa.Controller.toggle(back); }
        });
    }

    function openEpisodeMenu(ctx) {
        if (!configured()) return Lampa.Noty.show(t('no_client_id'));
        // После подключения только обновляем карточку. Открывать меню сразу
        // нельзя: оно перехватывает фокус в момент, когда человек ещё дожимает
        // подтверждение на телефоне, и случайный Enter молча отправляет в
        // Simkl первый пункт.
        if (!token()) return startPinAuth(function () { refresh(ctx); });

        // Куда вернуть фокус, когда список закроется. Имя контроллера карточки
        // от сборки к сборке менялось, поэтому спрашиваем текущий, а не зашиваем.
        var back = Lampa.Controller.enabled().name;

        fetchEpisodes(ctx, function (status) {
            var unwatched = unwatchedEpisodes(status);
            var items = [];

            // Отмечать поштучно или сезонами есть смысл, только пока есть что:
            // вышедшие и ещё не просмотренные серии
            if (unwatched.length) {
                items.push({
                    title: t('mark_episode'),
                    subtitle: t('next_episode', { code: episodeCode(unwatched[0]) }),
                    episodes: true
                });
                items.push({ title: t('mark_season'), seasons: true });
            }

            // Весь сериал — это все вышедшие непросмотренные серии поштучно.
            // status: completed отметил бы заново и уже просмотренные, а
            // повторный просмотр засчитывать нельзя. Нечего отмечать — нет и
            // пункта.
            if (unwatched.length) items.push({ title: t('whole_show'), whole: true });
            items.push({ title: t('similar'), subtitle: t('similar_sub'), similar: true });
            items.push({ title: t('open_on_simkl'), open: true });

            Lampa.Select.show({
                title: 'Simkl',
                items: items,
                onSelect: function (chosen) {
                    if (chosen.episodes) return openUnwatchedMenu(ctx, unwatched, back);
                    if (chosen.seasons) return openSeasonMenu(ctx, unwatched, back);

                    Lampa.Controller.toggle(back);

                    if (chosen.open) return openOnSimkl(ctx);
                    if (chosen.similar) return openSimilar(ctx);

                    if (chosen.whole) markUpTo(ctx, unwatched, unwatched.length - 1);
                },
                onBack: function () { Lampa.Controller.toggle(back); }
            });
        });
    }

    // --- Кнопка на фильме ----------------------------------------------------

    // У фильма выбирать нечего, кроме «посмотрел или нет», но делать это через
    // «Избранное» неочевидно — поэтому кнопка та же, что у сериала.
    function openMovieMenu(ctx) {
        if (!configured()) return Lampa.Noty.show(t('no_client_id'));
        if (!token()) return startPinAuth(function () { refresh(ctx); });

        var back = Lampa.Controller.enabled().name;

        fetchStatus(ctx.method, ctx.card.id, function (status) {
            var watched = movieWatched(status);
            var items = [];

            if (watched) items.push({ title: t('unmark_movie'), unmark: true });
            else items.push({ title: t('movie_watched'), mark: true });

            items.push({ title: t('similar'), subtitle: t('similar_sub'), similar: true });
            items.push({ title: t('open_on_simkl'), open: true });

            Lampa.Select.show({
                title: 'Simkl',
                items: items,
                onSelect: function (chosen) {
                    Lampa.Controller.toggle(back);

                    if (chosen.open) return openOnSimkl(ctx);
                    if (chosen.similar) return openSimilar(ctx);
                    if (chosen.mark) return sendHistory(ctx, null, t('movie_marked'));
                    if (chosen.unmark) unmarkMovie(ctx);
                },
                onBack: function () { Lampa.Controller.toggle(back); }
            });
        });
    }

    // Фильм смотрели, если он в «Просмотрено» или у него есть дата просмотра:
    // его могли досмотреть и перенести в другой список. Повторная отметка
    // такого — пересмотр, а его не засчитываем нигде.
    function movieWatched(status) {
        return !!status && (status.list === 'completed' || !!status.last_watched_at);
    }

    function unmarkMovie(ctx) {
        api({
            path: '/sync/history/remove',
            method: 'POST',
            auth: true,
            body: mediaBody(ctx.card, ctx.method, null),
            onDone: function () {
                invalidate(ctx.method, ctx.card.id);
                Lampa.Noty.show(t('unmarked_movie'));
                refresh(ctx);
            },
            onFail: function () {
                Lampa.Noty.show(t('unmark_failed'));
            }
        });
    }

    // --- Автоотметка ---------------------------------------------------------

    // Во встроенном плеере просмотрено — это больше 90% длительности: на
    // титрах человек обычно закрывает плеер, и 100% не бывает почти никогда.
    var WATCHED_PERCENT = 90;

    // Запуски встроенного плеера помним полдня: серию на паузе досматривают
    // вечером, а Lampa за это время могла и перезагрузиться
    var LAUNCH_TTL = 12 * 60 * 60 * 1000;

    var launches = {};
    var by_hash = {};

    function automark() {
        return Lampa.Storage.get(AUTOMARK_KEY, true) && ready();
    }

    function loadLaunches() {
        try {
            var saved = Lampa.Storage.get(LAUNCHES_KEY, '{}') || {};

            Object.keys(saved).forEach(function (id) {
                if (saved[id] && Date.now() - saved[id].at < LAUNCH_TTL) indexLaunch(saved[id]);
            });
        } catch (e) {
            console.error('Simkl: не удалось прочитать запуски', e);
        }
    }

    function persistLaunches() {
        var keep = {};

        Object.keys(launches).forEach(function (id) {
            if (Date.now() - launches[id].at < LAUNCH_TTL) keep[id] = launches[id];
        });

        launches = keep;

        try {
            Lampa.Storage.set(LAUNCHES_KEY, launches);
        } catch (e) {
            console.error('Simkl: не удалось записать запуски', e);
        }
    }

    function indexLaunch(entry) {
        launches[entry.id] = entry;
        if (entry.hash) by_hash[entry.hash] = entry;
    }

    // Lampa хранит прогресс под хэшем от сезона, серии и оригинального
    // названия — так его считают и балансеры, и торренты. Обратного хода нет,
    // поэтому перебираем серии сериала и смотрим, чей хэш совпал.
    var hash_places = {};

    function episodeHash(card, season, episode) {
        return Lampa.Utils.hash([season, season > 10 ? ':' : '', episode, card.original_name || card.original_title].join(''));
    }

    function placeByHash(card, hash) {
        var key = card.id;

        if (!hash_places[key]) {
            var map = {};
            var seasons = (card.seasons || []).filter(function (season) {
                return season.season_number > 0 && season.episode_count > 0;
            });

            // Без разбивки по сезонам — с запасом: хэш дешёвый
            if (!seasons.length) {
                for (var n = 1; n <= 30; n++) seasons.push({ season_number: n, episode_count: 120 });
            }

            seasons.forEach(function (season) {
                for (var e = 1; e <= season.episode_count; e++) {
                    map[episodeHash(card, season.season_number, e)] = { season: season.season_number, episode: e };
                }
            });

            hash_places[key] = map;
        }

        return hash_places[key][hash] || null;
    }

    function itemPlace(card, method, item) {
        if (method !== 'tv') return {};

        var season = Number(item.season);
        var episode = Number(item.episode);
        if (season && episode) return { season: season, episode: episode };

        var hash = item.timeline && item.timeline.hash;
        return hash ? placeByHash(card, hash) : null;
    }

    // Карточку плеер получает не всегда: тогда берём ту, с которой его открыли
    function playCard(data) {
        if (data.card && data.card.id) return data.card;
        if (data.movie && data.movie.id) return data.movie;

        var active = Lampa.Activity.active();
        if (!active) return null;

        return (active.card && active.card.id && active.card) ||
            (active.movie && active.movie.id && active.movie) || null;
    }

    // В Storage кладём только то, что нужно для отметки
    function launchCard(card) {
        return {
            id: card.id,
            title: card.title,
            name: card.name,
            original_title: card.original_title,
            original_name: card.original_name,
            release_date: card.release_date,
            first_air_date: card.first_air_date
        };
    }

    function launchEntry(card, method, place) {
        return {
            id: method + ':' + card.id + ':' + (method === 'tv' ? place.season + ':' + place.episode : 'movie'),
            at: Date.now(),
            card: launchCard(card),
            method: method,
            season: place.season,
            episode: place.episode,
            done: false
        };
    }

    // Встроенный плеер открыли — запоминаем каждую серию плейлиста под её
    // хэшем прогресса: досмотреть могут и не ту, с которой начали
    function registerPlay(data) {
        if (!automark() || !data) return;

        var card = playCard(data);
        if (!card || !Number(card.id)) return;

        var method = Core.cardMethod(card);
        var items = [data].concat(Array.isArray(data.playlist) ? data.playlist : []);

        items.forEach(function (item) {
            var hash = item && item.timeline && item.timeline.hash;
            if (!hash) return;

            var place = itemPlace(card, method, item);
            if (!place) return;

            var entry = launchEntry(card, method, place);
            var known = launches[entry.id];

            // Повторный запуск недосмотренной серии продолжает прежний
            if (known && !known.done) entry = known;

            entry.at = Date.now();
            entry.hash = hash;
            indexLaunch(entry);
        });

        persistLaunches();
    }

    // Внешний плеер о прогрессе ничего не сообщает — на macOS и iOS Lampa
    // открывает его ссылкой и больше ничего о нём не знает. Поэтому серия или
    // фильм отмечаются сразу при открытии. Только запущенная серия: что из
    // плейлиста досмотрят дальше, неизвестно.
    //
    // На Android так не делаем: там внешний плеер возвращает позицию в
    // Timeline, и работает то же правило 90%, что и во встроенном.
    function externalPlay(data) {
        if (!automark() || !data) return;
        if (isAndroid()) return registerPlay(data);

        var card = playCard(data);
        if (!card || !Number(card.id)) return;

        var method = Core.cardMethod(card);
        var place = itemPlace(card, method, data);

        if (!place) return console.warn('Simkl: не удалось понять, какая серия запущена');

        markWatched(launchEntry(card, method, place));

        if (data.torrent_hash) registerTorrent(data, card, method);
    }

    // --- Торренты во внешнем плеере ---------------------------------------------

    // Плейлист торрента внешний плеер играет сам: IINA переходит к следующей
    // серии, не возвращаясь в Lampa, и Lampa об этом не узнаёт. Зато знает
    // TorrServer — он помнит, какие файлы раздачи проигрывались (POST /viewed,
    // action list). Поэтому при запуске торрента запоминаем раздачу — хэш и
    // какой файл какой серии, — а потом спрашиваем у TorrServer, что из неё
    // играло, и отмечаем эти серии — только те, что плейлист прошёл подряд
    // от запущенной: до неё он не доходит, а дальше идёт без пропусков.
    // Отметки TorrServer на других файлах (открывали раньше, открылись
    // случайно) серию в Simkl не отмечают. Спрашиваем при возврате на вкладку и при
    // старте Lampa, пока раздача свежая. Уже просмотренное в Simkl не
    // отправляется — это решает markWatched по свежему статусу.
    var TORRENT_TTL = 3 * 24 * 60 * 60 * 1000;

    var torrents = {};

    function loadTorrents() {
        try {
            var saved = Lampa.Storage.get(TORRENTS_KEY, '{}') || {};

            Object.keys(saved).forEach(function (hash) {
                if (saved[hash] && Date.now() - saved[hash].at < TORRENT_TTL) torrents[hash] = saved[hash];
            });
        } catch (e) {
            console.error('Simkl: не удалось прочитать торренты', e);
        }
    }

    function persistTorrents() {
        try {
            Lampa.Storage.set(TORRENTS_KEY, torrents);
        } catch (e) {
            console.error('Simkl: не удалось записать торренты', e);
        }
    }

    // Номер файла раздачи у элемента — id: по нему же TorrServer и отдаёт
    // просмотренное (file_index)
    function registerTorrent(data, card, method) {
        var hash = String(data.torrent_hash).toLowerCase();
        var session = torrents[hash] || { files: {}, done: [] };
        var started = Number(data.id);

        session.at = Date.now();
        session.card = launchCard(card);
        session.method = method;
        // Порядок плейлиста с запущенной серии: дальше неё плеер и пойдёт
        session.chain = [];

        var playlist = Array.isArray(data.playlist) && data.playlist.length ? data.playlist : [data];
        var from = -1;

        playlist.forEach(function (item, i) {
            var index = item && Number(item.id);
            if (!index && index !== 0) return;
            if (index === started && from < 0) from = i;

            var place = itemPlace(card, method, item);
            if (place) session.files[index] = { season: place.season, episode: place.episode };
        });

        playlist.slice(Math.max(from, 0)).forEach(function (item) {
            var index = item && Number(item.id);
            if ((index || index === 0) && session.chain.indexOf(index) < 0) session.chain.push(index);
        });

        // Запущенная серия уже отмечена
        if ((started || started === 0) && session.done.indexOf(started) === -1) session.done.push(started);

        torrents[hash] = session;
        persistTorrents();
    }

    function pendingTorrents() {
        return Object.keys(torrents).filter(function (hash) {
            return Date.now() - torrents[hash].at < TORRENT_TTL;
        });
    }

    function checkTorrents() {
        var base = '';

        try {
            base = Lampa.Torserver.url();
        } catch (e) {}

        if (!base || !automark()) return;

        pendingTorrents().forEach(function (hash) {
            // Свой запрос, не Torserver.viewed: тот перед запросом обрывает
            // остальные запросы Lampa к TorrServer. Авторизацию TorrServer
            // Lampa.Reguest подставляет сам.
            new Lampa.Reguest().silent(base + '/viewed', function (list) {
                var session = torrents[hash];
                if (!session || !Array.isArray(list)) return;

                var opened = {};
                list.forEach(function (viewed) {
                    var index = Number(viewed && viewed.file_index);
                    if (index || index === 0) opened[index] = true;
                });

                // Сессия из старой версии без порядка — отмечать не по чему
                var chain = Array.isArray(session.chain) ? session.chain : [];

                for (var i = 0; i < chain.length; i++) {
                    var index = chain[i];
                    // Запущенную отметили при запуске; дальше — пока подряд
                    if (i > 0 && !opened[index]) break;

                    var place = session.files[index];
                    if (!place || session.done.indexOf(index) !== -1) continue;

                    session.done.push(index);
                    markWatched(launchEntry(session.card, session.method, place));
                }

                persistTorrents();
            }, function () {}, JSON.stringify({ action: 'list', hash: hash }));
        });
    }

    function startTorrents() {
        loadTorrents();

        // Вернулись на вкладку с Lampa — самое время спросить, что играло
        document.addEventListener('visibilitychange', function () {
            if (document.visibilityState === 'visible' && pendingTorrents().length) checkTorrents();
        });

        if (pendingTorrents().length) setTimeout(checkTorrents, 10000);
    }

    // --- Отметки серий в списке файлов торрента -----------------------------

    // В меню серии торрента (долгое нажатие) — отметить её просмотренной или
    // нет сразу в двух местах: в TorrServer, который помнит, какие файлы
    // раздачи проигрывались (по этим отметкам рисует галочки и выбирает
    // серию автостарт «Онлайн», а Simkl отмечает серии, проигранные
    // плейлистом во внешнем плеере), и в истории Simkl. Запуск не той серии
    // оставлял лишние отметки и там, и там.
    var file_lists = {};

    function fileList(hash) {
        if (!file_lists[hash]) file_lists[hash] = { card: null, method: '', files: {}, viewed: null, asked: false };
        return file_lists[hash];
    }

    function torrentServer() {
        try {
            return String(Lampa.Torserver.url() || '').replace(/\/+$/, '');
        } catch (e) {
            return '';
        }
    }

    // Свой запрос, не Torserver.viewed: тот обрывает остальные запросы
    // Lampa к TorrServer. Авторизацию Lampa.Reguest подставляет сам.
    function torrentViewedRequest(body, done, fail, text) {
        var base = torrentServer();
        if (!base) return fail && fail();

        var net = new Lampa.Reguest();
        net.timeout(5000);
        net.silent(base + '/viewed', done, fail || function () {}, JSON.stringify(body), text ? { dataType: 'text' } : undefined);
    }

    function torrentFileEvent(e) {
        if (!e || e.type === 'list_open' || e.type === 'list_close') {
            file_lists = {};
            return;
        }

        var element = e.element;
        if (!element || !element.torrent_hash) return;

        var hash = element.torrent_hash;
        var list = fileList(hash);
        var card = e.params && e.params.movie;

        if (e.type === 'render') {
            if (card && Number(card.id)) {
                list.card = launchCard(card);
                list.method = Core.cardMethod(card);
            }

            var season = Number(element.season);
            var episode = Number(element.episode);
            list.files[element.id] = list.method === 'tv' ? (season && episode ? { season: season, episode: episode } : null) : {};

            if (!list.asked) {
                list.asked = true;
                torrentViewedRequest({ action: 'list', hash: hash }, function (answer) {
                    list.viewed = {};
                    (Array.isArray(answer) ? answer : []).forEach(function (v) {
                        if (v && v.file_index !== undefined) list.viewed[v.file_index] = true;
                    });
                });
            }
        }

        if (e.type === 'onenter' && list.viewed) list.viewed[element.id] = true;

        if (e.type === 'onlong' && Array.isArray(e.menu) && torrentServer()) {
            var on = !!(list.viewed && list.viewed[element.id]);
            var place = list.files[element.id];
            var simkl = ready() && list.card && place;

            e.menu.push({
                title: on ? t('set_unwatched') : t('set_watched'),
                subtitle: simkl ? (on ? t('ts_remove_simkl') : t('ts_and_simkl')) : 'TorrServer',
                simkl_action: function () {
                    setTorrentFile(hash, list, element.id, !on);
                }
            });

            if (list.method === 'tv' && place && place.season) {
                var season_no = place.season;
                e.menu.push({
                    title: t('clear_season', { n: season_no }),
                    subtitle: simkl ? t('ts_remove_simkl') : 'TorrServer',
                    simkl_action: function () {
                        clearTorrentSeason(hash, list, season_no);
                    }
                });
            }

            if (list.viewed && Object.keys(list.viewed).length) {
                e.menu.push({
                    title: t('clear_all'),
                    subtitle: ready() && list.card ? t('ts_remove_simkl') : 'TorrServer',
                    simkl_action: function () {
                        clearTorrentFiles(hash, list);
                    }
                });
            }
        }
    }

    // Отметки TorrServer поменялись — сообщаем тем, кто их рисует («Онлайн»)
    function torrentViewedChanged(hash, index, on) {
        Lampa.Listener.send('torrent_viewed', { hash: hash, index: index, on: on });
    }

    // Серия, которую сняли сами, не должна вернуться автоотметкой: TorrServer
    // помнит её, пока мы его не попросили забыть, а checkTorrents отмечает
    // по его списку всё, чего нет в done
    function sessionFile(hash, index, on) {
        var session = torrents[String(hash).toLowerCase()];
        if (!session) return;

        var at = session.done.indexOf(index);
        if (on && at === -1) session.done.push(index);
        if (!on && at !== -1) session.done.splice(at, 1);
        persistTorrents();
    }

    function setTorrentFile(hash, list, index, on) {
        torrentViewedRequest({ action: on ? 'set' : 'rem', hash: hash, file_index: index }, function () {
            if (list.viewed) {
                if (on) list.viewed[index] = true;
                else delete list.viewed[index];
            }
            sessionFile(hash, index, on);
            torrentViewedChanged(hash, index, on);
        }, function () {
            Lampa.Noty.show(t('ts_no_answer'));
        }, true);

        var place = list.files[index];
        if (!ready() || !list.card || !place) return;

        var entry = launchEntry(list.card, list.method, place);
        if (on) markWatched(entry);
        else unmarkWatched(entry, [place]);
    }

    function clearTorrentFiles(hash, list) {
        var indexes = list.viewed ? Object.keys(list.viewed).map(Number) : [];

        torrentViewedRequest({ action: 'rem', hash: hash, file_index: -1 }, function () {
            list.viewed = {};
            indexes.forEach(function (index) {
                sessionFile(hash, index, false);
                torrentViewedChanged(hash, index, false);
            });
        }, function () {
            Lampa.Noty.show(t('ts_no_answer'));
        }, true);

        if (!ready() || !list.card) return;

        // Из Simkl — серии, которые были отмечены в этой раздаче
        var places = indexes.map(function (index) { return list.files[index]; }).filter(Boolean);
        if (list.method !== 'tv') places = places.length ? [{}] : [];
        if (places.length) unmarkWatched(launchEntry(list.card, list.method, places[0]), places);
    }

    // Весь сезон раздачи: у TorrServer нет снятия по списку, поэтому по
    // файлу; из Simkl — все серии сезона, что есть в раздаче (непросмотренные
    // unmarkWatched и так пропускает)
    function clearTorrentSeason(hash, list, season) {
        var indexes = Object.keys(list.files).map(Number).filter(function (index) {
            var place = list.files[index];
            return place && place.season === season;
        });
        if (!indexes.length) return;

        var left = indexes.length;
        var failed = false;

        indexes.forEach(function (index) {
            torrentViewedRequest({ action: 'rem', hash: hash, file_index: index }, function () {
                if (list.viewed) delete list.viewed[index];
                sessionFile(hash, index, false);
                torrentViewedChanged(hash, index, false);
                if (!--left && !failed) Lampa.Noty.show(t('season_cleared', { n: season }));
            }, function () {
                if (!failed) Lampa.Noty.show(t('ts_no_answer'));
                failed = true;
            }, true);
        });

        if (!ready() || !list.card) return;

        var places = indexes.map(function (index) { return list.files[index]; });
        unmarkWatched(launchEntry(list.card, list.method, places[0]), places);
    }

    // Убрать из истории Simkl фильм или серии. У аниме из нескольких частей
    // серия лежит в своей части под её нумерацией — как и при отметке.
    function unmarkWatched(entry, places) {
        var ctx = entryCtx(entry);

        if (entry.method !== 'tv') return unmarkMovie(ctx);

        delete episodes_cache[cacheKey('tv', entry.card.id)];

        fetchEpisodes(ctx, function (status) {
            var seasons = {};
            var parts = {};
            var known = {};

            ((status && status.seasons) || []).forEach(function (season) {
                (season.episodes || []).forEach(function (episode) {
                    known[season.number + ':' + episode.number] = episode;
                });
            });

            places.forEach(function (place) {
                var episode = known[place.season + ':' + place.episode];
                // Чего Simkl не считает просмотренным, не трогаем
                if (episode && !episode.watched) return;

                if (episode && episode.part) {
                    (parts[episode.part] = parts[episode.part] || []).push({ number: episode.local });
                } else {
                    (seasons[place.season] = seasons[place.season] || []).push({ number: place.episode });
                }
            });

            var body = {};
            var season_list = Object.keys(seasons).map(function (number) {
                return { number: Number(number), episodes: seasons[number] };
            });
            if (season_list.length) body = mediaBody(entry.card, 'tv', { seasons: season_list });

            var anime = Object.keys(parts).map(function (part) {
                return { ids: { simkl: Number(part) }, episodes: parts[part] };
            });
            if (anime.length) body.anime = anime;

            if (!season_list.length && !anime.length) return;

            var text = places.length === 1 ? episodeCode(places[0]) : t('torrent_episodes');

            api({
                path: '/sync/history/remove',
                method: 'POST',
                auth: true,
                body: body,
                onDone: function () {
                    invalidate('tv', entry.card.id);
                    Lampa.Noty.show(t('mark_removed', { what: text }));
                    refresh(ctx);
                },
                onFail: function () {
                    Lampa.Noty.show(t('unmark_failed'));
                }
            });
        });
    }

    // Действия своих пунктов в чужих меню (меню серии торрента): onSelect
    // там Lampa, и наших флагов она не знает — зовём действие после неё
    // Заодно снимаем замок с пунктов статусов (unlockMarks).
    function wrapSelect() {
        if (!Lampa.Select || !Lampa.Select.show || Lampa.Select.show.simkl_wrapped) return;

        var show = Lampa.Select.show;
        var wrapped = function (params) {
            unlockMarks(params);

            var items = params && Array.isArray(params.items) ? params.items : null;

            if (items && items.some(function (item) { return item && typeof item.simkl_action === 'function'; })) {
                var select = params.onSelect;
                params.onSelect = function (item) {
                    var result = select ? select.apply(this, arguments) : undefined;
                    if (item && typeof item.simkl_action === 'function') item.simkl_action();
                    return result;
                };
            }

            return show.apply(this, arguments);
        };

        wrapped.simkl_wrapped = true;
        Lampa.Select.show = wrapped;
    }

    function startTorrentMenu() {
        wrapSelect();
        Lampa.Listener.follow('torrent_file', torrentFileEvent);
    }

    function isAndroid() {
        try {
            return Lampa.Platform.is('android');
        } catch (e) {
            return false;
        }
    }

    function progress(entry, percent) {
        if (!entry || entry.done || !(percent > WATCHED_PERCENT)) return;

        entry.done = true;
        persistLaunches();
        markWatched(entry);
    }

    function entryCtx(entry) {
        var current = Core.currentCard();

        if (current && String(current.card.id) === String(entry.card.id)) return current;

        return { card: entry.card, method: entry.method, render: $() };
    }

    // Отмечаем только эту серию: в отличие от меню, где выбранная серия тянет
    // за собой все предыдущие, здесь известно ровно одно — её смотрели.
    // Уже отмеченное повторно не шлём, иначе Simkl посчитал бы пересмотр.
    // Смотрели ли уже — решает только Simkl: перед отметкой статус берётся
    // свежим, мимо кэша
    function markWatched(entry) {
        var ctx = entryCtx(entry);

        if (entry.method !== 'tv') {
            dropCache(cacheKey('movie', entry.card.id));

            return fetchStatus('movie', entry.card.id, function (status) {
                if (movieWatched(status)) return;
                sendHistory(ctx, null, t('movie_marked'));
            });
        }

        var code = episodeCode({ season: entry.season, episode: entry.episode });

        delete episodes_cache[cacheKey('tv', entry.card.id)];

        fetchEpisodes(ctx, function (status) {
            var place = null;

            ((status && status.seasons) || []).forEach(function (season) {
                if (season.number !== entry.season) return;

                (season.episodes || []).forEach(function (episode) {
                    if (episode.number === entry.episode) place = episode;
                });
            });

            if (place && place.watched) return;

            if (place && place.part) {
                return sendHistory(ctx, null, t('marked_code', { code: code }), {
                    anime: [{ ids: { simkl: place.part }, episodes: [{ number: place.local }] }]
                });
            }

            sendHistory(ctx, {
                seasons: [{ number: entry.season, episodes: [{ number: entry.episode }] }]
            }, t('marked_code', { code: code }));
        });
    }

    // Прогресс встроенного плеера, а на Android — и внешнего: Lampa пишет его
    // в Timeline под хэшем серии
    function followTimeline() {
        if (!Lampa.Timeline || !Lampa.Timeline.listener) return;

        Lampa.Timeline.listener.follow('update', function (e) {
            var data = e && e.data;
            if (!data || !data.road || !automark()) return;

            progress(by_hash[data.hash], Number(data.road.percent) || 0);
        });
    }

    function startAutomark() {
        loadLaunches();
        followTimeline();
        startTorrents();

        if (!Lampa.Player || !Lampa.Player.listener) return;

        Lampa.Player.listener.follow('start', registerPlay);
        Lampa.Player.listener.follow('external', externalPlay);
    }

    // --- Категории «Избранного» -------------------------------------------

    function ready() {
        return configured() && !!token();
    }

    function pushFavorite(card, list) {
        if (!ready()) return;

        var method = Core.cardMethod(card);

        // Просмотренный фильм «на потом» в Simkl не переносим: продолжения у
        // него не будет, а Simkl при переносе в «Буду смотреть» стирает у
        // фильма сам просмотр — last_watched_at становится null, и вернуть его
        // уже не по чему. Так «Закладки» и «Позже» и портили просмотренное.
        if (method === 'movie' && list === 'plantowatch') {
            dropCache(cacheKey(method, card.id));

            return fetchStatus(method, card.id, function (status) {
                if (movieWatched(status)) return redrawMarks(card);
                addToList(card, method, list);
            });
        }

        addToList(card, method, list);
    }

    function addToList(card, method, list) {
        api({
            path: '/sync/add-to-list',
            method: 'POST',
            auth: true,
            body: mediaBody(card, method, { to: list }),
            onDone: function (data) {
                if (rejected(data)) return Lampa.Noty.show(t('not_found_title'));

                invalidate(method, card.id);
                // Статус перечитываем: Simkl мог поставить не тот, что просили
                // (фильм из «Смотрю» — сразу «Просмотрено»). Карточку перерисовываем в любом
                // случае: с входом в CUB кнопка «Избранное» крутится, пока не
                // придёт state:changed, а CUB на статус без премиума его не шлёт
                fetchStatus(method, card.id, function () {
                    redrawMarks(card);

                    var current = Core.currentCard();
                    if (current && String(current.card.id) === String(card.id)) refresh(current);
                });
                Lampa.Noty.show('Simkl: ' + listName(list));
            },
            onFail: function () {
                redrawMarks(card);
                Lampa.Noty.show(t('status_failed'));
            }
        });
    }

    function dropFavorite(card, list) {
        if (!ready()) return;

        var method = Core.cardMethod(card);

        fetchStatus(method, card.id, function (status) {
            // Снимаем только то, что сами же и поставили. Если в Simkl лежит
            // другой статус, человек менял его там — затирать это нельзя.
            if (!status || status.list !== list) return;

            api({
                path: '/sync/history/remove',
                method: 'POST',
                auth: true,
                body: mediaBody(card, method, null),
                onDone: function () {
                    invalidate(method, card.id);
                    Lampa.Noty.show(t('removed_lists'));
                }
            });
        });
    }

    // --- Выгрузка «Избранного» -----------------------------------------------

    // Категории «Избранного» уходят в Simkl по мере того, как их ставят, но
    // то, что лежало там до подключения аккаунта или ставилось на другом
    // устройстве, так и оставалось бы в Lampa. Поэтому раз в сутки и по
    // кнопке в настройках выгружаем всё, чего в Simkl ещё нет ни в одном
    // списке. Что уже есть — не трогаем: статус могли поменять на simkl.com.
    var EXPORT_EVERY = 24 * 60 * 60 * 1000;
    var EXPORT_BATCH = 100;

    // Карточка бывает в нескольких категориях сразу — берём самую сильную:
    // «Просмотрено» важнее «Брошено», то важнее «Смотрю», а «Позже» и
    // «Закладки» — самое слабое
    var EXPORT_ORDER = ['viewed', 'thrown', 'look', 'wath', 'book'];

    function favoriteCards() {
        var all = {};
        var wanted = {};
        var order = [];

        try {
            all = Lampa.Favorite.all() || {};
        } catch (e) {
            console.error('Simkl: не удалось прочитать «Избранное»', e);
        }

        EXPORT_ORDER.forEach(function (category) {
            (all[category] || []).forEach(function (card) {
                if (!card || !Number(card.id)) return;
                // Карточки других каталогов tmdb-id не несут
                if (card.source && card.source !== 'tmdb' && card.source !== 'cub') return;

                var method = Core.cardMethod(card);
                var key = method + ':' + Number(card.id);
                if (wanted[key]) return;

                wanted[key] = { card: card, method: method, to: FAVORITE_MAP[category] };
                order.push(key);
            });
        });

        return order.map(function (key) { return { key: key, item: wanted[key] }; });
    }

    // Чего Simkl не нашёл, помним: иначе тот же фильм уходил бы в каждой
    // ежедневной выгрузке и каждый раз давал плашку «не найдено». Сама
    // выгрузка такие пропускает молча, кнопка «Синхронизировать» пробует
    // заново — вдруг Simkl его уже завёл.
    function notFound() {
        try {
            return Lampa.Storage.get(NOT_FOUND_KEY, '{}') || {};
        } catch (e) {
            return {};
        }
    }

    function exportFavorites(manual, after) {
        var finish = after || function () {};

        if (!ready()) {
            if (manual) Lampa.Noty.show(t('not_connected_noty'));
            return finish();
        }

        var cards = favoriteCards();

        if (!cards.length) {
            if (manual) Lampa.Noty.show(t('nothing_to_export'));
            return finish();
        }

        // Свежая библиотека: выгрузка решает, чего в Simkl нет
        library_cache = null;

        loadLibrary(function (rows) {
            var have = libraryKeys(rows);
            var planned = libraryKeys(rows, ['plantowatch']);

            var lost_before = notFound();

            // Найденное с тех пор в библиотеке больше не «ненайденное»
            Object.keys(lost_before).forEach(function (key) {
                if (have[key]) delete lost_before[key];
            });

            var missing = cards.filter(function (entry) {
                return !have[entry.key] && (manual || !lost_before[entry.key]);
            }).map(function (entry) {
                return entry.item;
            });

            // Фильм в «Просмотрено» у Lampa, а в Simkl — в «Буду смотреть»:
            // это прежние «Закладки» и «Позже» стёрли у него просмотр. Отмечаем
            // просмотренным заново — в Simkl он сейчас не просмотрен, так что
            // пересмотром это не станет.
            var repair = cards.filter(function (entry) {
                return entry.item.method === 'movie' && entry.item.to === 'completed' && planned[entry.key];
            }).map(function (entry) {
                return entry.item;
            });

            Lampa.Storage.set(EXPORT_KEY, Date.now());
            Lampa.Storage.set(NOT_FOUND_KEY, lost_before);

            if (!missing.length && !repair.length) {
                if (manual) Lampa.Noty.show(t('all_exported'));
                return finish();
            }

            sendExport(missing, function (added, lost_keys) {
                var lost_now = notFound();
                var fresh = 0;

                lost_keys.forEach(function (key) {
                    if (!lost_now[key]) fresh++;
                    lost_now[key] = Date.now();
                });

                missing.forEach(function (item) {
                    var key = item.method + ':' + Number(item.card.id);
                    if (lost_keys.indexOf(key) === -1) delete lost_now[key];
                });

                Lampa.Storage.set(NOT_FOUND_KEY, lost_now);

                // О ненайденном говорим один раз, когда его не нашли впервые;
                // по кнопке — всегда
                var lost = manual ? lost_keys.length : fresh;

                repairWatched(repair, function (repaired) {
                    entries_cache = {};
                    library_cache = null;
                    clearCache();

                    var text = [];
                    if (added || manual) text.push(t('exported', { n: added }));
                    if (lost) text.push(t('export_lost', { n: lost }));
                    if (repaired) text.push(t('export_repaired', { n: repaired }));

                    if (text.length) Lampa.Noty.show('Simkl: ' + text.join(', '));
                    finish();
                });
            });
        }, function () {
            if (manual) Lampa.Noty.show(t('lists_failed'));
            finish();
        });
    }

    // add-to-list — только статус, события просмотра он не пишет, так что
    // пересмотров выгрузка не создаёт. Пачками по сотне, одна за другой.
    // done(added, lost_keys): сколько добавлено и ключи method:tmdb того, чего
    // Simkl не нашёл. not_found повторяет присланное, tmdb-id там есть.
    function sendExport(items, done) {
        var added = 0;
        var lost = [];

        function next(index) {
            var batch = items.slice(index, index + EXPORT_BATCH);
            if (!batch.length) return done(added, lost);

            var body = {};

            batch.forEach(function (item) {
                var media = mediaBody(item.card, item.method, { to: item.to });
                var kind = item.method === 'tv' ? 'shows' : 'movies';

                (body[kind] = body[kind] || []).push(media[kind][0]);
            });

            api({
                path: '/sync/add-to-list',
                method: 'POST',
                auth: true,
                body: body,
                onDone: function (data) {
                    var ok = (data && data.added) || {};
                    var missing = (data && data.not_found) || {};

                    added += (ok.movies || []).length + (ok.shows || []).length;

                    [['movies', 'movie'], ['shows', 'tv']].forEach(function (pair) {
                        (missing[pair[0]] || []).forEach(function (item) {
                            var tmdb = Number(item && item.ids && item.ids.tmdb);
                            if (tmdb) lost.push(pair[1] + ':' + tmdb);
                        });
                    });

                    next(index + EXPORT_BATCH);
                },
                // Сбой сети — не «не найдено»: в следующий раз попробуем снова
                onFail: function () {
                    done(added, lost);
                }
            });
        }

        next(0);
    }

    function repairWatched(items, done) {
        if (!items.length) return done(0);

        var repaired = 0;

        function next(index) {
            var batch = items.slice(index, index + EXPORT_BATCH);
            if (!batch.length) return done(repaired);

            api({
                path: '/sync/history',
                method: 'POST',
                auth: true,
                body: {
                    movies: batch.map(function (item) { return mediaBody(item.card, 'movie', null).movies[0]; })
                },
                onDone: function (data) {
                    // added.movies тут ноль: Simkl не считает это новым
                    // просмотром. Итог виден в statuses — какой статус стал.
                    ((data && data.added && data.added.statuses) || []).forEach(function (entry) {
                        if (entry.response && entry.response.status === 'completed') repaired++;
                    });
                    next(index + EXPORT_BATCH);
                },
                onFail: function () { done(repaired); }
            });
        }

        next(0);
    }

    // --- Продолжения аниме ----------------------------------------------------

    // У обычного сериала новый сезон — часть того же тайтла, и Simkl сам
    // возвращает его в «Смотрю». У аниме продолжение — отдельный тайтл
    // («Dorohedoro Season 2», «Ninja Kamui: Red Vendetta»), и в списки оно
    // само не попадает: досмотрел первую часть — а второй нигде нет. Поэтому
    // для каждого аниме из «Просмотрено» и «Смотрю» ищем продолжения тем же
    // animeParts, что собирает части на карточке, и те, которых нет ни в
    // одном списке, кладём в «Смотрю» — и вышедшие, и ещё не вышедшие:
    // «Буду смотреть» — это то, что ещё не начинали, а сериал начат. Что
    // лежит в любом списке, включая брошенное, не трогаем — значит, решали
    // руками.
    //
    // Прежняя версия клала не вышедшие продолжения в «Буду смотреть» и
    // запоминала их в SEQUELS_KEY. Те из них, что там и лежат, переносим в
    // «Смотрю».
    var SEQUEL_WORKERS = 3;

    function syncSequels(manual, done) {
        var finish = done || function () {};
        if (!ready()) return finish(0);

        loadLibrary(function (rows) {
            var have = libraryKeys(rows);
            var planned_now = libraryKeys(rows, ['plantowatch']);
            var send = [];

            try {
                (Lampa.Storage.get(SEQUELS_KEY, '[]') || []).forEach(function (id) {
                    if (planned_now['simkl:' + id]) send.push(Number(id));
                });
            } catch (e) {}

            var bases = rows.filter(function (row) {
                var ids = rowMedia(row).ids || {};

                return row.type === 'anime' && rowMethod(row) === 'tv' && Number(ids.tmdb) && ids.simkl &&
                    (row.item.status === 'completed' || row.item.status === 'watching');
            });

            pool(bases, SEQUEL_WORKERS, function (row, next) {
                var ids = rowMedia(row).ids;

                animeParts(Number(ids.tmdb), ids.simkl, function (parts) {
                    (parts || []).forEach(function (id) {
                        if (!have['simkl:' + id] && send.indexOf(id) === -1) send.push(id);
                    });
                    next();
                });
            }, function () {
                if (!send.length) {
                    Lampa.Storage.set(SEQUELS_KEY, []);
                    if (manual) Lampa.Noty.show(t('no_sequels'));
                    return finish(0);
                }

                api({
                    path: '/sync/add-to-list',
                    method: 'POST',
                    auth: true,
                    body: {
                        shows: send.map(function (id) { return { ids: { simkl: id }, to: 'watching' }; })
                    },
                    onDone: function () {
                        Lampa.Storage.set(SEQUELS_KEY, []);

                        entries_cache = {};
                        library_cache = null;
                        clearCache();

                        Lampa.Noty.show(t('sequels_added', { n: send.length }));
                        finish(send.length);
                    },
                    onFail: function () {
                        if (manual) Lampa.Noty.show(t('sequels_failed'));
                        finish(0);
                    }
                });
            });
        }, function () {
            if (manual) Lampa.Noty.show(t('lists_failed'));
            finish(0);
        });
    }

    function scheduleExport() {
        var last = Number(Lampa.Storage.get(EXPORT_KEY, 0)) || 0;

        if (ready() && Date.now() - last > EXPORT_EVERY) {
            // Не в момент старта: Lampa в это время и так грузит главную
            setTimeout(function () { exportFavorites(false); }, 15000);
        }

        // Продолжения — при каждом старте: состав частей каждого аниме лежит
        // в кэше неделю, так что обычно это три запроса за библиотекой
        if (ready()) setTimeout(function () { syncSequels(false); }, 20000);
    }

    function followFavorite() {
        Lampa.Favorite.listener.follow('add', function (e) {
            var list = e.card && FAVORITE_MAP[e.where];
            if (list) pushFavorite(e.card, list);
        });

        Lampa.Favorite.listener.follow('remove', function (e) {
            // Снятие статуса в Simkl не уходит. Сменить статус в меню — это
            // для Lampa снять старый и поставить новый, и /sync/history/remove
            // по старому шёл бы наперегонки с add-to-list по новому: мог
            // убрать тайтл из Simkl совсем, а с ним и все отметки серий.
            if (MARKS.indexOf(e.where) !== -1) return;

            var list = e.card && FAVORITE_MAP[e.where];
            if (list) dropFavorite(e.card, list);
        });
    }

    // --- Статусы на постерах --------------------------------------------------

    // Метки «Смотрю», «Просмотрено», «Брошено» на постерах и пункты статусов в
    // меню карточки Lampa держит в закладках CUB, а их сервер теперь пускает
    // только с премиумом: bookmarks/add с типом look, viewed или thrown без
    // подписки отвечает 555 «Нет премиум доступа» (обычные «Закладки»
    // ставятся). Поэтому статус берём из Simkl: подменяем Lampa.Favorite.check
    // — через него метку читают постер, кнопка «Избранное» на карточке и меню.
    // Пункты статусов в меню разблокируем, выбор уходит в Simkl по FAVORITE_MAP.
    var MARKS_KEY = 'simkl_marks';
    var MARKS = ['look', 'viewed', 'scheduled', 'continued', 'thrown'];
    var MARKS_EVERY = 10 * 60 * 1000;
    // Источники с tmdb-id: у карточек других (Кинопоиск и т. п.) свои id, и
    // по ним метка встала бы на чужой тайтл
    var MARK_SOURCES = ['tmdb', 'cub', SOURCE];

    var marks = {};
    var marks_at = 0;
    var marks_loading = false;
    // Последний результат check: меню, которое строится сразу за ним, берёт
    // «выбрано» отсюда (родное меню постера без премиума его не ставит)
    var last_check = null;
    // Её карточка и метки CUB до подмены — для «убрать из Simkl»
    var last_card = null;
    var last_raw = null;

    function loadMarks() {
        try {
            marks = Lampa.Storage.get(MARKS_KEY, '{}') || {};
        } catch (e) {
            console.error('Simkl: не удалось прочитать статусы', e);
        }
    }

    function persistMarks() {
        try {
            Lampa.Storage.set(MARKS_KEY, marks);
        } catch (e) {
            console.error('Simkl: не удалось записать статусы', e);
        }
    }

    // «Смотрю» и «Отложено» Simkl — «Смотрю» в Lampa. «Продолжение следует»
    // по Simkl не рисуем: досмотренный до конца сериал в «Смотрю» — тоже
    // «Смотрю». В меню этот пункт остаётся и ставит «Смотрю» (FAVORITE_MAP).
    function markOf(list) {
        if (list === 'completed') return 'viewed';
        if (list === 'dropped') return 'thrown';
        if (list === 'plantowatch') return 'scheduled';
        return 'look';
    }

    function markKey(card) {
        if (!card || !Number(card.id)) return '';
        if (card.source && MARK_SOURCES.indexOf(card.source) === -1) return '';

        return Core.cardMethod(card) + ':' + Number(card.id);
    }

    // Без card — перерисовать все постеры. Причина update без method: на
    // read Lampa перезагружает экран, а на add — пересчитывает расписание
    function redrawMarks(card) {
        Lampa.Listener.send('state:changed', card ? { target: 'favorite', reason: 'update', card: card } : { target: 'favorite', reason: 'update' });
    }

    function setMark(method, id, mark) {
        var key = method + ':' + Number(id);
        if ((marks[key] || '') === (mark || '')) return;

        if (mark) marks[key] = mark;
        else delete marks[key];

        persistMarks();
        redrawMarks({ id: Number(id) });
    }

    function statusMark(method, id, status) {
        if (!ready()) return;
        if (!status || !status.list) return setMark(method, id, '');

        setMark(method, id, markOf(status.list));
    }

    // Вся библиотека разом: три запроса. Аниме из частей сводится к сериалу,
    // его метка — по самой «живой» части, как ряды панели (LIST_RANK).
    function refreshMarks(force) {
        if (!ready() || marks_loading) return;
        if (!force && Date.now() - marks_at < MARKS_EVERY) return;

        marks_loading = true;

        loadLibrary(function (rows) {
            var entries = rows.map(function (row) {
                var item = rowEntry(row);
                if (!item) return null;

                item.status = row.item.status;
                item.mark = markOf(row.item.status);

                return item;
            }).filter(Boolean);

            normalize(entries, function (resolved) {
                var next = {};
                var rank = {};

                resolved.forEach(function (item) {
                    if (!item.tmdb || !(item.status in LIST_RANK)) return;

                    var key = item.method + ':' + item.tmdb;
                    if (key in rank && rank[key] <= LIST_RANK[item.status]) return;

                    rank[key] = LIST_RANK[item.status];
                    next[key] = item.mark;
                });

                marks = next;
                marks_at = Date.now();
                marks_loading = false;

                persistMarks();
                redrawMarks();
            });
        }, function () {
            marks_loading = false;
        });
    }

    function wrapFavoriteCheck() {
        var check = Lampa.Favorite && Lampa.Favorite.check;
        if (!check || check.simkl_wrapped) return;

        var wrapped = function (card) {
            var status = check.apply(this, arguments);
            var mark = ready() && marks[markKey(card)];

            last_card = card;
            last_raw = {};
            MARKS.forEach(function (m) { last_raw[m] = !!(status && status[m]); });

            if (mark && status) {
                // Simkl — источник правды: старая метка CUB рядом не нужна
                MARKS.forEach(function (m) { status[m] = m === mark; });
                status.any = true;
            }

            last_check = ready() ? status : null;

            return status;
        };

        wrapped.simkl_wrapped = true;
        Lampa.Favorite.check = wrapped;
    }

    function markItem(item) {
        return !!(item && item.collect && MARKS.indexOf(item.where || item.type) !== -1);
    }

    // Пункты статусов без премиума Lampa рисует с замком: noenter и onDraw,
    // который по нажатию зовёт окно покупки. Снимаем и то и другое, а
    // «выбрано» ставим по Simkl.
    function unlockMarks(params) {
        var items = params && Array.isArray(params.items) ? params.items : null;
        if (!ready() || !items || !items.some(markItem)) return;

        var status = last_check;
        var card = last_card;
        var raw = last_raw;
        var mark = card && marks[markKey(card)];
        var enabled = Lampa.Controller.enabled().name;

        items.forEach(function (item) {
            if (!markItem(item)) return;

            item.noenter = false;
            item.ghost = false;
            delete item.onDraw;
            if (status) item.picked = !!status[item.where || item.type];

            // Выбор уже отмеченного статуса Simkl — убрать тайтл из Simkl.
            // Lampa сочла бы это новой установкой: в CUB статуса нет. Свой
            // onSelect у пункта Select зовёт раньше общего, так что до Lampa
            // выбор не доходит
            if (mark && (item.where || item.type) === mark) {
                item.onSelect = function () { removeStatus(card, raw, enabled); };
            }
        });

        var draw = params.onDraw;

        if (draw) {
            params.onDraw = function (html, item) {
                if (markItem(item)) return;
                return draw.apply(this, arguments);
            };
        }
    }

    // Убрать из Simkl можно только через /sync/history/remove, а он стирает и
    // отметки серий — поэтому спрашиваем. Гонки, из-за которой снятие при смене
    // статуса не уходит в Simkl (см. followFavorite), здесь нет: это отдельное
    // действие, следом ничего не ставится. Старую метку CUB под ним снимаем
    // тоже, иначе она вылезла бы на постер вместо убранной.
    function removeStatus(card, raw, enabled) {
        var method = Core.cardMethod(card);
        var mark = marks[markKey(card)];

        function back() {
            Lampa.Controller.toggle(enabled);
        }

        Lampa.Select.show({
            title: t('remove_q'),
            items: [
                {
                    title: t('remove'),
                    subtitle: mark === 'scheduled' ? Core.cardTitle(card) : t('remove_warn'),
                    remove: true
                },
                { title: t('cancel') }
            ],
            onBack: back,
            onSelect: function (item) {
                back();
                if (!item.remove) return;

                api({
                    path: '/sync/history/remove',
                    method: 'POST',
                    auth: true,
                    body: mediaBody(card, method, null),
                    onDone: function () {
                        invalidate(method, card.id);
                        setMark(method, card.id, '');

                        MARKS.forEach(function (m) {
                            if (raw && raw[m]) Lampa.Favorite.remove(m, card);
                        });

                        fetchStatus(method, card.id, function () {
                            redrawMarks(card);

                            var current = Core.currentCard();
                            if (current && String(current.card.id) === String(card.id)) refresh(current);
                        });

                        Lampa.Noty.show(t('removed_lists'));
                    },
                    onFail: function () {
                        Lampa.Noty.show(t('remove_failed'));
                    }
                });
            }
        });
    }

    function startMarks() {
        loadMarks();
        wrapFavoriteCheck();
        wrapSelect();

        // Постеры главной бывают отрисованы раньше, чем загрузился плагин.
        // Метки из кэша рисуем сразу, не дожидаясь Simkl: при сбое сети или
        // Simkl иначе они так и не появились бы
        if (ready() && Object.keys(marks).length) redrawMarks();

        setTimeout(function () { refreshMarks(true); }, 8000);

        document.addEventListener('visibilitychange', function () {
            if (document.visibilityState === 'visible') refreshMarks(false);
        });
    }

    function onCard(ctx) {
        if (!configured()) return;

        // У сериала в меню выбирают, что отмечено — серия, сезон или всё
        // целиком, у фильма — просмотрен он или нет
        if (Lampa.Storage.get(BUTTON_KEY, true)) {
            Core.cardButton(ctx, {
                className: 'simkl-status-button',
                // Пока статус не пришёл — как у непросмотренного
                icon: BUTTON_ICONS.none,
                title: 'Simkl',
                after: '.button--play',
                onEnter: function () {
                    if (ctx.method === 'tv') openEpisodeMenu(ctx);
                    else openMovieMenu(ctx);
                }
            });
        }

        // Комментарии MyShows — только у сериалов: фильмов в его API нет
        if (ctx.method === 'tv' && Lampa.Storage.get(COMMENTS_KEY, true)) {
            Core.cardButton(ctx, {
                className: 'simkl-comments-button',
                icon: COMMENTS_ICON,
                title: t('comments'),
                after: '.simkl-status-button',
                onEnter: function () { openComments(ctx); }
            });
        }

        refresh(ctx);
    }

    // --- Комментарии MyShows --------------------------------------------------

    // Русских комментариев к сериалам больше всего на MyShows, и до него можно
    // достучаться из браузера: JSON-RPC без ключа, CORS открыт. Комментарии
    // там привязаны к сериям, у сериала целиком их нет. Поэтому кнопка
    // «Комментарии» спрашивает сезон, а потом показывает по каждой его серии
    // десять лучших комментариев по рейтингу.
    var MYSHOWS_API = 'https://api.myshows.me/v2/rpc/';
    var COMMENTS_TOP = 10;

    // Пилот — место отзывов о сериале целиком: у S01E01 в 1,5–3,6 раза больше
    // комментариев, чем у серий в середине сезона, и треть из них — о сериале
    // вообще. Поэтому «О сериале» — это лучшие комментарии пилота, и их больше.
    // Финал сезона так же собирает итоги сезона.
    var PILOT_TOP = 20;
    var COMMENTS_WORKERS = 3;

    var COMMENTS_ICON = '<svg viewBox="0 0 24 24" fill="currentColor">' +
        '<path d="M4 3h16a2 2 0 0 1 2 2v11a2 2 0 0 1-2 2H9l-5 4v-4H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2zm3 5v2h10V8H7zm0 4v2h7v-2H7z"></path>' +
        '</svg>';

    // Сериал MyShows по карточке Lampa — один раз за сеанс
    var myshows_ids = {};

    function myshows(method, params, done, fail) {
        Core.request({
            url: MYSHOWS_API,
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'Accept-Language': 'ru' },
            body: { jsonrpc: '2.0', method: method, params: params, id: 1 },
            onDone: function (data) {
                // Ошибки JSON-RPC приходят с HTTP 200, в теле
                if (data && data.result) done(data.result);
                else fail(data && data.error);
            },
            onFail: function () { fail(null); }
        });
    }

    // tmdb-id MyShows не понимает, а IMDb — да (shows.GetByExternalId). IMDb
    // берём у TMDB. Нет его — ищем по оригинальному названию и году.
    function findMyshows(card, done, fail) {
        if (myshows_ids[card.id]) return done(myshows_ids[card.id]);

        function remember(id) {
            myshows_ids[card.id] = id;
            done(id);
        }

        function search() {
            var title = card.original_name || card.original_title || card.name || card.title;
            var year = Core.cardYear(card);

            myshows('shows.Search', { query: title }, function (list) {
                var found = (list || []).filter(function (show) {
                    return !year || !show.year || Math.abs(show.year - year) <= 1;
                })[0];

                if (found) remember(found.id);
                else fail();
            }, fail);
        }

        tmdbGet('tv/' + card.id + '/external_ids', function (ids) {
            var imdb = ids && ids.imdb_id;
            if (!imdb) return search();

            // Числом: «tt0903747» с ведущим нулём MyShows не находит, а 903747 — да
            myshows('shows.GetByExternalId', { id: Number(String(imdb).replace(/^tt/, '')), source: 'imdb' }, function (show) {
                if (show && show.id) remember(show.id);
                else search();
            }, search);
        });
    }

    function openComments(ctx) {
        var back = Lampa.Controller.enabled().name;

        Lampa.Noty.show(t('ms_searching'));

        findMyshows(ctx.card, function (id) {
            myshows('shows.GetById', { showId: id, withEpisodes: true }, function (show) {
                var seasons = {};

                (show.episodes || []).forEach(function (episode) {
                    if (episode.isSpecial || !episode.seasonNumber) return;

                    var season = seasons[episode.seasonNumber] || (seasons[episode.seasonNumber] = { episodes: [], comments: 0 });
                    season.episodes.push(episode);
                    season.comments += episode.commentsCount || 0;
                });

                var numbers = Object.keys(seasons).map(Number).sort(function (a, b) { return a - b; });
                if (!numbers.length) return Lampa.Noty.show(t('ms_no_episodes'));

                numbers.forEach(function (number) {
                    seasons[number].episodes.sort(function (a, b) { return a.episodeNumber - b.episodeNumber; });
                });

                var items = numbers.map(function (number) {
                    var season = seasons[number];
                    return {
                        title: t('season_n', { n: number }),
                        subtitle: plural(season.episodes.length, 'episode') +
                            ' · ' + plural(season.comments, 'comment'),
                        number: number
                    };
                });

                var pilot = seasons[numbers[0]].episodes[0];

                if (pilot && pilot.commentsCount) {
                    items.unshift({
                        title: t('about_show'),
                        subtitle: t('pilot_best', { count: plural(pilot.commentsCount, 'comment') }),
                        pilot: true
                    });
                }

                Lampa.Select.show({
                    title: t('ms_title'),
                    items: items,
                    onSelect: function (chosen) {
                        if (chosen.pilot) {
                            return showComments(ctx, Core.cardTitle(ctx.card) + ' · ' + t('about_suffix'), numbers[0], [
                                { episode: pilot, top: PILOT_TOP }
                            ], back);
                        }

                        var episodes = seasons[chosen.number].episodes;
                        var finale = seasonFinale(episodes);

                        // Финал — первым, как итоги сезона; дальше по порядку
                        var blocks = episodes.filter(function (episode) {
                            return episode !== finale;
                        }).map(function (episode) {
                            return { episode: episode, top: COMMENTS_TOP };
                        });

                        if (finale) blocks.unshift({ episode: finale, top: COMMENTS_TOP, label: t('season_recap') });

                        showComments(ctx, Core.cardTitle(ctx.card) + ' · ' + t('season_low', { n: chosen.number }), chosen.number, blocks, back);
                    },
                    onBack: function () { Lampa.Controller.toggle(back); }
                });
            }, function () {
                Lampa.Noty.show(t('ms_show_failed'));
            });
        }, function () {
            Lampa.Noty.show(t('ms_not_found'));
        });
    }

    // Текст комментария приходит с HTML-сущностями (&quot;). Раскодируем
    // через DOMParser — он ничего не исполняет, — а вставляем как текст.
    function plainText(value) {
        try {
            return new DOMParser().parseFromString(String(value || ''), 'text/html').documentElement.textContent || '';
        } catch (e) {
            return String(value || '');
        }
    }

    function topComments(list, top) {
        return (list || []).filter(function (comment) {
            return comment && !comment.isDeleted && !comment.isBad && comment.comment;
        }).sort(function (a, b) {
            return (b.rating || 0) - (a.rating || 0);
        }).slice(0, top || COMMENTS_TOP);
    }

    // Финал — последняя серия сезона, если она уже вышла. У идущего сезона
    // последняя вышедшая серия ещё не финал, итогов у него нет.
    function seasonFinale(episodes) {
        var last = episodes[episodes.length - 1];
        if (!last || episodes.length < 3) return null;

        var aired = Date.parse(last.airDateUTC || last.airDate);
        return aired && aired <= Date.now() ? last : null;
    }

    // blocks: [{ episode, top, label }] — серии в том порядке, в каком их
    // показывать, сколько лучших комментариев у каждой и подпись над ней
    function showComments(ctx, title, number, blocks, back) {
        var results = [];
        var names = {};
        var waiting = 2;
        var episodes = blocks.map(function (block) { return block.episode; });

        Lampa.Noty.show(t('ms_loading'));

        // Названия серий у MyShows только латиницей — русские берём у TMDB
        tmdbGet('tv/' + ctx.card.id + '/season/' + number, function (season) {
            ((season && season.episodes) || []).forEach(function (episode) {
                if (episode.name) names[episode.episode_number] = episode.name;
            });
            render();
        });

        pool(episodes, COMMENTS_WORKERS, function (episode, next) {
            if (!episode.commentsCount) {
                results[episodes.indexOf(episode)] = { episode: episode, comments: [] };
                return next();
            }

            myshows('shows.EpisodeComments', { episodeId: episode.id }, function (data) {
                var block = blocks[episodes.indexOf(episode)];
                results[episodes.indexOf(episode)] = { episode: episode, comments: topComments(data && data.comments, block.top) };
                next();
            }, function () {
                results[episodes.indexOf(episode)] = { episode: episode, comments: [], failed: true };
                next();
            });
        }, render);

        function render() {
            if (--waiting) return;

            var html = $('<div class="simkl-comments"></div>');

            results.forEach(function (row, index) {
                var episode = row.episode;
                var head = $('<div class="simkl-comments__episode"></div>');
                var label = blocks[index].label;

                head.text((label ? label + ' · ' : '') + episodeCode({ season: number, episode: episode.episodeNumber }) + ' · ' +
                    (names[episode.episodeNumber] || plainText(episode.title)) + ' ');
                head.append($('<span class="simkl-comments__count"></span>').text(
                    plural(episode.commentsCount || 0, 'comment')
                ));
                html.append(head);

                if (!row.comments.length) {
                    html.append($('<div class="simkl-comments__empty"></div>').text(
                        row.failed ? t('load_failed') : t('no_comments')
                    ));
                    return;
                }

                row.comments.forEach(function (comment) {
                    var item = $('<div class="simkl-comment selector"></div>');
                    var rating = comment.rating || 0;

                    item.append($('<div class="simkl-comment__meta"></div>').text(
                        ((comment.user && comment.user.login) || t('anonymous')) + ' · ' +
                        formatDate(comment.createdAt) + ' · ' + (rating > 0 ? '+' : '') + rating
                    ));
                    item.append($('<div class="simkl-comment__text"></div>').text(plainText(comment.comment)));
                    html.append(item);
                });
            });

            Lampa.Modal.open({
                title: title,
                html: html,
                size: 'large',
                onBack: function () {
                    Lampa.Modal.close();
                    Lampa.Controller.toggle(back);
                }
            });
        }
    }

    // --- Карточки TMDB -----------------------------------------------------

    // Грид рисует сама Lampa, и ей нужны карточки TMDB — с ними бесплатно
    // приезжают постер, оценка, бейдж типа и русское название.
    //
    // Русское название, кстати, из Simkl не достать: в поиске оно у него есть
    // («Игра престолов» находится), но наружу отдаются только английские —
    // language принимает единственное значение en, а language, locale и
    // title_language на детальных эндпоинтах молча игнорируются.
    //
    // Данные карточки не меняются, так что кэш вечный: платим запросами один
    // раз, при следующем открытии экрана он уже собран.
    var cards = {};
    var card_queue = [];
    var card_active = 0;

    // Три запроса разом: сорок параллельных телевизор не обрадуют, а по одному
    // экран собирался бы заметно долго.
    var CARD_WORKERS = 3;

    function loadCards() {
        try {
            cards = Lampa.Storage.get(CARDS_KEY, '{}') || {};
        } catch (e) {
            console.error('Simkl: не удалось прочитать кэш карточек', e);
        }
    }

    // Язык входит в ключ: после смены языка Lampa кэш не должен отдавать
    // карточку, набранную для прошлого.
    function cardKey(method, id) {
        return Lampa.Storage.get('language', 'ru') + ':' + method + ':' + id;
    }

    // В Storage кладём только то, из чего Lampa собирает карточку: полный
    // ответ TMDB с описанием и сезонами раздул бы хранилище на ровном месте.
    function trim(data, method) {
        return {
            id: data.id,
            name: data.name,
            title: data.title,
            original_name: data.original_name,
            original_title: data.original_title,
            poster_path: data.poster_path,
            backdrop_path: data.backdrop_path,
            first_air_date: data.first_air_date,
            release_date: data.release_date,
            vote_average: data.vote_average,
            // Дата выхода последней вышедшей серии — для подписи в «Продолжить просмотр»
            last_air_date: data.last_air_date,
            source: 'tmdb',
            media_type: method
        };
    }

    // Одну и ту же карточку могут попросить разом — подписи рекомендаций
    // ссылаются на один источник по двадцать раз. В сеть уходит один запрос.
    var card_waiting = {};

    function tmdbCard(method, id, callback) {
        var key = cardKey(method, id);

        if (cards[key]) return callback(cards[key]);
        if (card_waiting[key]) return card_waiting[key].push(callback);

        card_waiting[key] = [callback];

        tmdbGet(method + '/' + id, function (data) {
            if (data && data.id) cards[key] = trim(data, method);

            var waiting = card_waiting[key];
            delete card_waiting[key];

            waiting.forEach(function (fn) { fn(cards[key] || null); });
        });
    }

    // Любой запрос к TMDB идёт через одну очередь: и карточки, и рекомендации
    function tmdbGet(path, done) {
        card_queue.push({ path: path, done: done });
        pumpCards();
    }

    function pumpCards() {
        if (!card_active && !card_queue.length) {
            try {
                Lampa.Storage.set(CARDS_KEY, cards);
            } catch (e) {
                console.error('Simkl: не удалось записать кэш карточек', e);
            }
            return;
        }

        while (card_active < CARD_WORKERS && card_queue.length) {
            run(card_queue.shift());
        }

        function run(task) {
            card_active++;

            // Через Lampa.Reguest и Lampa.TMDB, а не своим запросом: только так
            // работают пользовательские настройки ключа и прокси к TMDB.
            var url = Lampa.TMDB.api(task.path +
                (task.path.indexOf('?') === -1 ? '?' : '&') +
                'api_key=' + Lampa.TMDB.key() +
                '&language=' + Lampa.Storage.get('language', 'ru'));

            function next() {
                card_active--;
                pumpCards();
            }

            new Lampa.Reguest().silent(url, function (data) {
                task.done(data);
                next();
            }, function () {
                task.done(null);
                next();
            });
        }
    }

    // --- Панель Simkl: разделы ------------------------------------------------

    // Одна страница грида. Карточки TMDB берутся только для неё, так что список
    // на пятьсот тайтлов стоит двадцати запросов, а не пятисот.
    var PAGE_SIZE = 20;

    // Список раздела собирается целиком и держится в памяти: листание страниц
    // не должно каждый раз заново ходить в Simkl.
    var ENTRIES_TTL = 5 * 60 * 1000;
    var entries_cache = {};

    // TMDB отдаёт дату выхода без времени, «2026-07-26». Через new Date её не
    // пропускаем: полночь по UTC западнее Гринвича превращается в предыдущий день.
    function airDate(value) {
        var parts = String(value || '').split('-');
        if (parts.length !== 3) return '';

        return parts[2] + '.' + parts[1] + '.' + parts[0].slice(2);
    }

    // Запись раздела: что открыть и что подписать под постером. Без tmdb-id
    // карточку не собрать. Аниме без него ещё можно найти по simkl-id (см.
    // resolveAnime), остальное просто выпадает.
    function entry(method, ids, label, anime) {
        var tmdb = simklTmdb(ids, method);
        var simkl = ids && (ids.simkl || ids.simkl_id);

        // У аниме simkl-id нужен и при tmdb-id — по нему часть сводится к
        // сериалу целиком (см. partsBase)
        if (tmdb) return { method: method, tmdb: tmdb, simkl: anime ? simkl : undefined, label: label };
        if (anime && simkl) return { method: method, tmdb: 0, simkl: simkl, label: label };

        return null;
    }

    // Продолжения аниме Simkl, как MyAnimeList, заводит отдельными тайтлами:
    // «Slay The Gods 2», «Dorohedoro Season 2». В TMDB это сезоны одного
    // сериала, и в списке у такой записи tmdb-id нет. В деталях он бывает
    // прямо в ids, а если нет — есть у предыдущей части в relations. Карточку
    // в любом случае открываем у сериала целиком.
    var anime_tmdb = {};

    function loadAnimeTmdb() {
        try {
            anime_tmdb = Lampa.Storage.get(ANIME_TMDB_KEY, '{}') || {};
        } catch (e) {
            console.error('Simkl: не удалось прочитать сопоставления аниме', e);
        }
    }

    function parentTmdb(data) {
        var own = Number(data && data.ids && data.ids.tmdb);
        if (own) return own;

        var related = (data && data.relations) || [];

        for (var i = 0; i < related.length; i++) {
            var kind = String(related[i].relation_type || '');
            var tmdb = Number(related[i].ids && related[i].ids.tmdb);

            // Только предыдущие части того же сериала: сиквел, спин-офф или
            // полнометражка — это уже другой тайтл в TMDB
            var same_show = kind === 'prequel' || kind.indexOf('season') === 0;

            if (tmdb && same_show && related[i].anime_type !== 'movie') return tmdb;
        }

        return 0;
    }

    function resolveAnime(list, done) {
        var missing = list.filter(function (item) { return !item.tmdb && item.simkl; });
        var waiting = missing.length;

        if (!waiting) return done(list);

        // Сопоставление не меняется, поэтому помним его навсегда. Ненайденное
        // не запоминаем: Simkl может проставить связь позже.
        function finish() {
            if (--waiting) return;

            try {
                Lampa.Storage.set(ANIME_TMDB_KEY, anime_tmdb);
            } catch (e) {
                console.error('Simkl: не удалось записать сопоставления аниме', e);
            }

            done(list);
        }

        missing.forEach(function (item) {
            if (anime_tmdb[item.simkl]) {
                item.tmdb = anime_tmdb[item.simkl];
                return finish();
            }

            api({
                path: '/anime/' + encodeURIComponent(item.simkl) + '?extended=full',
                auth: true,
                onDone: function (data) {
                    var tmdb = parentTmdb(data);

                    if (tmdb) {
                        anime_tmdb[item.simkl] = tmdb;
                        item.tmdb = tmdb;
                    }

                    finish();
                },
                onFail: finish
            });
        });
    }

    // Аниме у Simkl — отдельная корзина, не часть сериалов: /sync/all-items/shows
    // его не отдаёт вовсе. Поэтому любой раздел про сериалы собирает обе.
    // Корзины приходят каждая под своим ключом — shows, movies или anime, —
    // и тип записи берётся из пути, по которому её забрали.
    function fetchBuckets(paths, done, fail) {
        var rows = [];
        var waiting = paths.length;
        var failed_once = false;

        paths.forEach(function (path, index) {
            var type = path.split(/[/?]/)[0];

            api({
                path: '/sync/all-items/' + path,
                auth: true,
                onDone: function (data) {
                    rows[index] = ((data && data[type]) || []).filter(function (item) {
                        return item && (item.show || item.movie);
                    }).map(function (item) {
                        return { type: type, item: item };
                    });

                    if (--waiting === 0 && !failed_once) done([].concat.apply([], rows));
                },
                onFail: function () {
                    if (failed_once) return;
                    failed_once = true;
                    fail();
                }
            });
        });
    }

    function rowMedia(row) {
        return row.item.show || row.item.movie;
    }

    // Аниме-фильм в TMDB — фильм, всё остальное аниме — сериал
    function rowMethod(row) {
        if (row.type === 'movies') return 'movie';
        if (row.type === 'anime' && animeMovie(row.item.anime_type, rowMedia(row).ids)) return 'movie';
        return 'tv';
    }

    // Аниме, которое в TMDB — фильм. У аниме-фильмов и OVA Simkl кладёт
    // tmdb-id не в tmdb, а в tmdbm — id фильма TMDB. У «Final Fantasy VII:
    // Advent Children» тип ova, tmdb нет, а tmdbm — 647, и без этого поля
    // плагин считал его сериалом без tmdb-id и не находил в списках.
    function animeMovie(type, ids) {
        return type === 'movie' || !!(ids && ids.tmdbm && !ids.tmdb);
    }

    // tmdb-id записи Simkl: у сериала — tmdb, у фильма — tmdb или tmdbm
    function simklTmdb(ids, method) {
        if (!ids) return 0;
        return Number(ids.tmdb) || (method === 'movie' ? Number(ids.tmdbm) || 0 : 0);
    }

    function rowEntry(row, label) {
        return entry(rowMethod(row), rowMedia(row).ids, label, row.type === 'anime');
    }

    function byDateDesc(field) {
        return function (a, b) {
            return (Date.parse(b.item[field]) || 0) - (Date.parse(a.item[field]) || 0);
        };
    }

    // Где остановился — самая дальняя отмеченная серия. Готовое поле
    // last_watched для этого не годится: это серия, отмеченная последней по
    // времени, и после отметки задним числом оно показывает не туда —
    // «Вальхалла» с двумя досмотренными сезонами числилась на S01E08. С
    // extended=full в seasons приходят именно отмеченные серии.
    //
    // У аниме сезон не пишем: каждое продолжение у Simkl — отдельная запись со
    // своей нумерацией с первого сезона, и «S01E05» у второй части вводило бы
    // в заблуждение. Остаётся номер серии внутри части.
    function furthestWatched(item, anime) {
        var best = null;

        (item.seasons || []).forEach(function (season) {
            // Сезон 0 — спецвыпуски, по ним «где остановился» не считают
            if (!season.number) return;

            (season.episodes || []).forEach(function (episode) {
                var further = !best || season.number > best.season ||
                    (season.number === best.season && episode.number > best.episode);

                if (further) best = { season: season.number, episode: episode.number };
            });
        });

        if (!best) return anime ? '' : item.last_watched;

        return episodeCode(anime ? { episode: best.episode } : best);
    }

    // Всё, что в «Смотрю» и где остались вышедшие непросмотренные серии — в том
    // числе ещё не начатое: в «Смотрю» оно стоит не просто так.
    function loadUnfinished(done, fail) {
        var paths = [
            'shows/watching?extended=full',
            'anime/watching?extended=full'
        ];

        fetchBuckets(paths, function (rows) {
            rows = rows.filter(function (row) {
                var item = row.item;

                row.watched = item.watched_episodes_count || 0;
                row.aired = (item.total_episodes_count || 0) - (item.not_aired_episodes_count || 0);

                return row.watched < row.aired;
            });

            // Не начатое без даты просмотра уходит в конец само
            rows.sort(byDateDesc('last_watched_at'));

            // «S02E08 · 10 из 16 · 26.07.26»: где остановился, сколько из
            // вышедшего посмотрено и когда вышла последняя серия. Дата есть
            // только в карточке TMDB, поэтому подпись собирается, когда та приехала.
            done(rows.map(function (row) {
                var last = furthestWatched(row.item, row.type === 'anime');
                var progress = t('progress', { watched: row.watched, total: row.aired });

                if (row.type !== 'anime') {
                    return rowEntry(row, function (card) {
                        return [last, progress, airDate(card.last_air_date)].filter(Boolean).join(' · ');
                    });
                }

                // Запись аниме в корзине — это одна часть, а карточка TMDB —
                // сериал целиком. Если он собран из нескольких частей, подпись
                // берём у всего сериала, как на карточке: иначе у «Slay the
                // Gods» здесь стояло бы «0 из 15» второй части, а там «15 из 30».
                return rowEntry(row, function (card, done) {
                    var date = airDate(card.last_air_date);

                    fetchStatus('tv', card.id, function (status) {
                        if (status && status.merged) {
                            var whole = t('progress', { watched: status.episodes_watched, total: status.episodes_aired });
                            return done([status.last_code, whole, date].filter(Boolean).join(' · '));
                        }

                        done([last, progress, date].filter(Boolean).join(' · '));
                    });
                });
            }));
        }, fail);
    }

    // Вся библиотека — три запроса, по одному на фильмы, сериалы и аниме, со
    // всеми статусами сразу. Из неё собираются ряды панели, исключения в
    // рекомендациях и выгрузка «Избранного». Держим столько же, сколько
    // собранные разделы, и сбрасываем вместе с ними.
    var library_cache = null;

    function loadLibrary(done, fail) {
        if (library_cache && Date.now() - library_cache.at < ENTRIES_TTL) return done(library_cache.rows);

        fetchBuckets(['movies', 'shows', 'anime'], function (rows) {
            library_cache = { at: Date.now(), rows: rows };
            done(rows);
        }, fail);
    }

    // Что уже есть в любом списке, по tmdb-id и simkl-id
    function libraryKeys(rows, statuses) {
        var keys = {};

        rows.forEach(function (row) {
            if (statuses && statuses.indexOf(row.item.status) === -1) return;

            var ids = rowMedia(row).ids || {};

            if (ids.simkl) keys['simkl:' + ids.simkl] = true;
            var tmdb = simklTmdb(ids, rowMethod(row));
            if (tmdb) keys[rowMethod(row) + ':' + tmdb] = true;
        });

        return keys;
    }

    // Один список Simkl одного типа: «Сериалы · Смотрю», «Фильмы · Брошено».
    // Отложенное и брошенное — по последнему просмотру, «Буду смотреть» — по
    // дате добавления, свежее сверху.
    function loadLibraryRow(type, status, done, fail) {
        loadLibrary(function (rows) {
            var list = rows.filter(function (row) {
                return row.type === type && row.item.status === status;
            });

            list.sort(byDateDesc(status === 'plantowatch' ? 'added_to_watchlist_at' : 'last_watched_at'));

            var entries = list.map(function (row) { return rowEntry(row); });
            withoutHigher(type, status, entries, done, fail);
        }, fail);
    }

    // Расхождения «Избранного» с Simkl: карточка в категории, которая уходит
    // в Simkl, а там лежит в другом списке или её нет вовсе. Подпись — откуда
    // и куда: «Позже → в Simkl: Просмотрено». Причины бывают такие: статус
    // поменяли на simkl.com, а выгрузка «Избранного» уже лежащее не трогает;
    // просмотренный фильм «Позже» и «Закладки» в «Буду смотреть» не переносят;
    // тайтла нет в Simkl (уйдёт со следующей выгрузкой) или карточка не из
    // TMDB. Сверка односторонняя: что есть в Simkl, но нет в «Избранном», —
    // не расхождение, синхронизация идёт из Lampa.
    var LIST_RANK = { watching: 0, hold: 1, plantowatch: 2, completed: 3, dropped: 4 };

    function loadMismatches(done, fail) {
        var all = {};

        try {
            all = Lampa.Favorite.all() || {};
        } catch (e) {
            console.error('Simkl: не удалось прочитать «Избранное»', e);
        }

        // Карточка бывает в нескольких категориях — сверяем самую сильную,
        // как и выгрузка
        var seen = {};
        var cards = [];

        EXPORT_ORDER.forEach(function (category) {
            (all[category] || []).forEach(function (card) {
                if (!card || !Number(card.id)) return;

                var key = Core.cardMethod(card) + ':' + Number(card.id);
                if (seen[key]) return;

                seen[key] = true;
                cards.push({ card: card, category: category });
            });
        });

        if (!cards.length) return done([]);

        loadLibrary(function (rows) {
            var entries = rows.map(function (row) {
                var item = rowEntry(row);
                if (item) item.status = row.item.status;
                return item;
            }).filter(Boolean);

            normalize(entries, function (resolved) {
                // У аниме из частей статус сериала — самый «живой» из частей
                var status = {};

                resolved.forEach(function (item) {
                    if (!item.tmdb) return;

                    var key = item.method + ':' + item.tmdb;
                    if (!(key in status) || LIST_RANK[item.status] < LIST_RANK[status[key]]) status[key] = item.status;
                });

                var lost = notFound();

                done(cards.map(function (entry) {
                    var card = entry.card;
                    var method = Core.cardMethod(card);
                    var want = FAVORITE_MAP[entry.category];
                    var found = status[method + ':' + Number(card.id)];
                    var foreign = card.source && card.source !== 'tmdb' && card.source !== 'cub';

                    if (found === want) return null;
                    // Фильм в «Смотрю» Simkl сам переводит в «Просмотрено»
                    if (method === 'movie' && want === 'watching' && found === 'completed') return null;

                    var where = foreign ? t('not_tmdb')
                        : found ? t('on_simkl', { list: listName(found) })
                        : lost[method + ':' + Number(card.id)] ? t('simkl_unknown')
                        : t('not_on_simkl');

                    return {
                        method: method,
                        tmdb: Number(card.id),
                        card: card,
                        label: t('fav_' + entry.category) + ' → ' + where
                    };
                }).filter(Boolean));
            });
        }, fail);
    }

    // Аниме у Simkl — несколько тайтлов, а карточка TMDB одна, и части бывают в
    // разных списках: продолжение «Человека-бензопилы» в «Смотрю», а другая
    // часть — в «Буду смотреть». Карточка показывается в одном ряду — самом
    // «живом» из тех, где лежат её части (LIST_RANK). Отсюда же: досмотренный
    // первый сезон «Дорохедоро» при втором в «Смотрю» — не в «Просмотрено»,
    // это сериал, который смотрят. Сравниваем по карточке TMDB, когда части
    // уже сведены к сериалу целиком (normalize).
    function withoutHigher(type, status, entries, done, fail) {
        var higher = Object.keys(LIST_RANK).filter(function (other) {
            return LIST_RANK[other] < LIST_RANK[status];
        });

        if (!higher.length) return done(entries);

        var busy = {};
        var waiting = higher.length;

        higher.forEach(function (other) {
            loadEntries('library:' + type + ':' + other, function (list) {
                list.forEach(function (item) { busy[item.method + ':' + item.tmdb] = true; });
                next();
            }, next);
        });

        function next() {
            if (--waiting) return;

            normalize(entries.filter(Boolean), function (resolved) {
                done(resolved.filter(function (item) {
                    return !busy[item.method + ':' + item.tmdb];
                }));
            });
        }
    }

    // --- Рекомендации --------------------------------------------------------

    // Рекомендации к тайтлу меняются медленно, а сериалов в истории бывают
    // сотни — поэтому ответ на каждый хранится неделю.
    var RECS_TTL = 7 * 24 * 60 * 60 * 1000;

    // Сколько просмотренных сериалов берём в расчёт — каждый источник это
    // запрос. Берём случайные, а не последние: иначе рекомендации всегда
    // крутились бы вокруг одних и тех же свежих сериалов.
    var RECS_SOURCES = 40;

    // Simkl разрешает параллельные запросы к деталям, но сорок разом ни к
    // чему — хватит четырёх.
    var SIMKL_WORKERS = 4;

    var recs = {};

    function loadRecs() {
        try {
            var saved = Lampa.Storage.get(RECS_KEY, '{}') || {};

            Object.keys(saved).forEach(function (key) {
                if (saved[key] && Date.now() - saved[key].at < RECS_TTL) recs[key] = saved[key];
            });
        } catch (e) {
            console.error('Simkl: не удалось прочитать кэш рекомендаций', e);
        }
    }

    function persistRecs() {
        try {
            Lampa.Storage.set(RECS_KEY, recs);
        } catch (e) {
            console.error('Simkl: не удалось записать кэш рекомендаций', e);
        }
    }

    // Оценка человека делает источник весомее или легче: то, что он оценил
    // на 9, говорит о вкусе больше, чем проходное на 5. Оценённое ниже 5 в
    // источники не попадает вовсе (см. recSources) — советовать похожее на
    // то, что не понравилось, незачем.
    function ratingWeight(rating) {
        if (!rating) return 1;
        if (rating >= 8) return 1.3;
        if (rating <= 5) return 0.6;
        return 1;
    }

    // Источники — сериалы и аниме, которые реально смотрели: досмотренные и
    // начатые в «Смотрю». Брошенное и «Буду смотреть» о вкусе
    // не говорят. Вся библиотека при этом нужна целиком — рекомендовать то,
    // что уже в любом списке, включая брошенное, незачем.
    // Тасовка Фишера — Йетса: каждый порядок равновероятен, в отличие от
    // sort со случайным компаратором
    function shuffled(items) {
        var copy = items.slice();

        for (var i = copy.length - 1; i > 0; i--) {
            var j = Math.floor(Math.random() * (i + 1));
            var swap = copy[i];

            copy[i] = copy[j];
            copy[j] = swap;
        }

        return copy;
    }

    function recSources(done, fail) {
        loadLibrary(function (rows) {
            var library = libraryKeys(rows);
            var sources = [];

            rows.forEach(function (row) {
                if (row.type === 'movies') return;

                var ids = rowMedia(row).ids || {};
                var method = rowMethod(row);
                var status = row.item.status;

                var started = status === 'watching' && row.item.last_watched_at;
                if (method !== 'tv' || !(status === 'completed' || started)) return;
                if (row.item.user_rating && row.item.user_rating < 5) return;

                sources.push({
                    method: 'tv',
                    tmdb: Number(ids.tmdb) || 0,
                    simkl: ids.simkl,
                    anime: row.type === 'anime',
                    weight: ratingWeight(row.item.user_rating),
                    at: Date.parse(row.item.last_watched_at) || 0
                });
            });

            // Продолжения аниме без своего tmdb-id сводятся к сериалу целиком
            resolveAnime(sources, function (resolved) {
                var seen = {};

                sources = shuffled(resolved.filter(function (source) {
                    if (!source.tmdb || seen[source.tmdb]) return false;

                    seen[source.tmdb] = true;
                    library['tv:' + source.tmdb] = true;
                    return true;
                })).slice(0, RECS_SOURCES);

                done(sources, library);
            });
        }, fail);
    }

    // Рекомендации TMDB к сериалу сразу приходят готовыми карточками — с
    // русским названием и постером, так что отдельный запрос за карточкой
    // не нужен.
    function tmdbRecs(source, done) {
        var key = 'tmdb:' + Lampa.Storage.get('language', 'ru') + ':' + source.tmdb;
        if (recs[key]) return done(recs[key].list);

        tmdbGet('tv/' + source.tmdb + '/recommendations', function (data) {
            if (!data || !Array.isArray(data.results)) return done([]);

            var list = data.results.filter(function (item) {
                return item && item.id;
            }).map(function (item) {
                return { method: 'tv', tmdb: item.id, card: trim(item, 'tv') };
            });

            recs[key] = { at: Date.now(), list: list };
            done(list);
        });
    }

    // У Simkl рекомендации лежат прямо в деталях тайтла, users_recommendations.
    // Это публичный эндпоинт, токен не нужен — и так ответ берётся из кэша
    // Cloudflare. tmdb-id в рекомендациях обычно есть, у продолжений аниме —
    // нет, их потом сводит resolveAnime.
    function simklRecs(source, done) {
        var key = 'simkl:' + source.simkl;
        if (recs[key]) return done(recs[key].list);

        api({
            path: '/' + (source.anime ? 'anime' : 'tv') + '/' + encodeURIComponent(source.simkl),
            onDone: function (data) {
                var list = simklRecItems(data);

                recs[key] = { at: Date.now(), list: list };
                done(list);
            },
            onFail: function () { done([]); }
        });
    }

    function simklRecItems(data) {
        return ((data && data.users_recommendations) || []).map(function (item) {
            var movie = item.type === 'movie' || animeMovie(item.anime_type, item.ids);

            return {
                method: movie ? 'movie' : 'tv',
                tmdb: simklTmdb(item.ids, movie ? 'movie' : 'tv'),
                simkl: item.ids && item.ids.simkl
            };
        }).filter(function (item) {
            return item.tmdb || item.simkl;
        });
    }

    // --- Похожее на один тайтл ----------------------------------------------

    // Пункт «Похожее» в меню кнопки: рекомендации TMDB и Simkl к этому
    // фильму или сериалу вперемешку, через одну. Под постером — откуда
    // совет. Просмотренное и брошенное не предлагаем, «Смотрю» и «Буду
    // смотреть» оставляем: это как раз то, что человек и сам собирался.
    function loadSimilar(method, tmdb, done, fail) {
        var from_tmdb = null;
        var from_simkl = null;

        function finish() {
            if (!from_tmdb || !from_simkl) return;

            resolveAnime(from_simkl, function () {
                loadLibrary(function (rows) {
                    var seen_before = libraryKeys(rows, ['completed', 'dropped']);
                    var merged = {};
                    var list = [];

                    function add(item, source) {
                        if (!item.tmdb) return;

                        var key = item.method + ':' + item.tmdb;
                        if (key === method + ':' + tmdb || seen_before[key]) return;
                        if (item.simkl && seen_before['simkl:' + item.simkl]) return;

                        if (merged[key]) {
                            if (merged[key].from.indexOf(source) === -1) merged[key].from.push(source);
                            if (!merged[key].card && item.card) merged[key].card = item.card;
                            return;
                        }

                        merged[key] = { method: item.method, tmdb: item.tmdb, card: item.card, from: [source] };
                        list.push(merged[key]);
                    }

                    for (var i = 0; i < Math.max(from_tmdb.length, from_simkl.length); i++) {
                        if (from_tmdb[i]) add(from_tmdb[i], 'TMDB');
                        if (from_simkl[i]) add(from_simkl[i], 'Simkl');
                    }

                    done(list.map(function (item) {
                        return { method: item.method, tmdb: item.tmdb, card: item.card, label: item.from.join(' · ') };
                    }));
                }, fail);
            });
        }

        tmdbGet(method + '/' + tmdb + '/recommendations', function (data) {
            from_tmdb = ((data && data.results) || []).filter(function (item) {
                return item && item.id;
            }).map(function (item) {
                return { method: method, tmdb: item.id, card: trim(item, method) };
            });

            finish();
        });

        // Simkl-id по tmdb-id: у сериала он бывает и аниме — тогда детали в
        // /anime, а не в /tv
        api({
            path: '/search/id?tmdb=' + encodeURIComponent(tmdb) + '&type=' + (method === 'tv' ? 'show' : 'movie'),
            auth: true,
            onDone: function (data) {
                var hit = Array.isArray(data) ? data[0] : null;
                var simkl = hit && hit.ids && hit.ids.simkl;

                if (!simkl) {
                    from_simkl = [];
                    return finish();
                }

                var kind = hit.type === 'anime' ? 'anime' : (hit.type === 'movie' ? 'movies' : 'tv');

                api({
                    path: '/' + kind + '/' + encodeURIComponent(simkl),
                    onDone: function (details) {
                        from_simkl = simklRecItems(details);
                        finish();
                    },
                    onFail: function () {
                        from_simkl = [];
                        finish();
                    }
                });
            },
            onFail: function () {
                from_simkl = [];
                finish();
            }
        });
    }

    function openSimilar(ctx) {
        openSection('similar:' + ctx.method + ':' + ctx.card.id, t('similar_to', { title: Core.cardTitle(ctx.card) }));
    }

    // Не больше workers заданий разом, done — когда отработали все
    function pool(items, workers, task, done) {
        var index = 0;
        var active = 0;

        function next() {
            if (index >= items.length && !active) return done();

            while (active < workers && index < items.length) {
                active++;

                task(items[index++], function () {
                    active--;
                    next();
                });
            }
        }

        next();
    }

    // Подпись: на какой из просмотренных сериалов больше всего похоже —
    // «как «Во все тяжкие» +2». Название источника берём из TMDB, у
    // Simkl оно только английское.
    function recLabel(from) {
        return function (card, done) {
            tmdbCard('tv', from[0], function (source) {
                if (!source) return done('');

                var name = t('quoted', { title: source.name || source.title || source.original_name });
                var more = from.length - 1;

                done(t('like', { name: name }) + (more ? ' +' + more : ''));
            });
        };
    }

    // Сводный рейтинг: каждая рекомендация добавляет баллы, тем больше, чем
    // выше она в списке у источника и чем выше человек оценил сам источник.
    // Сериал, который советуют к нескольким просмотренным, поднимается наверх.
    function loadRecommended(provider, done, fail) {
        recSources(function (sources, library) {
            if (!sources.length) return done([]);

            var fetch = provider === 'simkl' ? simklRecs : tmdbRecs;
            var scores = {};
            var order = [];

            function add(item, source, points) {
                var key = item.tmdb ? item.method + ':' + item.tmdb : 'simkl:' + item.simkl;
                var entry_score = scores[key];

                if (!entry_score) {
                    entry_score = scores[key] = { item: item, score: 0, from: [] };
                    order.push(key);
                }

                entry_score.score += points;
                entry_score.from.push({ tmdb: source.tmdb, points: points });
            }

            var workers = provider === 'simkl' ? SIMKL_WORKERS : sources.length;

            pool(sources, workers, function (source, next) {
                fetch(source, function (list) {
                    // Баллы быстро падают с местом в списке: иначе первый
                    // десяток занимал бы один любимый сериал, а не лучшее
                    // от каждого по очереди
                    list.forEach(function (item, index) {
                        add(item, source, source.weight / (1 + index * 0.3));
                    });
                    next();
                });
            }, function () {
                persistRecs();

                var items = order.map(function (key) { return scores[key]; });

                resolveAnime(items.map(function (row) { return row.item; }), function () {
                    // После сведения аниме к сериалу одна карточка может
                    // прийти под двумя ключами — баллы складываем
                    var merged = {};
                    var list = [];

                    items.forEach(function (row) {
                        var item = row.item;
                        if (!item.tmdb) return;
                        if (library[item.method + ':' + item.tmdb]) return;
                        if (item.simkl && library['simkl:' + item.simkl]) return;

                        var key = item.method + ':' + item.tmdb;

                        if (merged[key]) {
                            merged[key].score += row.score;
                            merged[key].from = merged[key].from.concat(row.from);
                            return;
                        }

                        merged[key] = row;
                        list.push(row);
                    });

                    list.sort(function (a, b) { return b.score - a.score; });

                    done(list.map(function (row) {
                        // Источники по вкладу, каждый один раз
                        var from = [];

                        row.from.sort(function (a, b) { return b.points - a.points; }).forEach(function (part) {
                            if (from.indexOf(part.tmdb) === -1) from.push(part.tmdb);
                        });

                        return {
                            method: row.item.method,
                            tmdb: row.item.tmdb,
                            card: row.item.card,
                            label: recLabel(from)
                        };
                    }));
                });
            });
        }, fail);
    }

    // Часть аниме — к сериалу целиком: по известному составу частей, а
    // продолжение без tmdb-id — через resolveAnime
    function normalize(list, done) {
        list.forEach(function (item) {
            var base = item.method === 'tv' && item.simkl && partsBase(item.simkl);
            if (base) item.tmdb = base;
        });

        resolveAnime(list, done);
    }

    function loadEntries(url, done, fail) {
        var hit = entries_cache[url];
        if (hit && Date.now() - hit.at < ENTRIES_TTL) return done(hit.entries);

        function store(list) {
            normalize(list.filter(Boolean), function (resolved) {
                // Два сезона одного аниме сводятся к одной карточке TMDB —
                // показываем её один раз, по первой, то есть свежей, записи
                var seen = {};
                var clean = resolved.filter(function (item) {
                    var key = item.method + ':' + item.tmdb;
                    if (!item.tmdb || seen[key]) return false;

                    seen[key] = true;
                    return true;
                });

                entries_cache[url] = { at: Date.now(), entries: clean };
                done(clean);
            });
        }

        var parts = String(url).split(':');

        if (url === 'unfinished') return loadUnfinished(store, fail);
        if (url === 'mismatch') return loadMismatches(store, fail);
        if (parts[0] === 'library') return loadLibraryRow(parts[1], parts[2], store, fail);
        if (parts[0] === 'similar') return loadSimilar(parts[1], Number(parts[2]), store, fail);
        if (url === 'recs_tmdb') return loadRecommended('tmdb', store, fail);
        if (url === 'recs_simkl') return loadRecommended('simkl', store, fail);

        fail();
    }

    // Подпись под постером — единственное, чего нет у родной карточки: там
    // стоит год, и пересчитывает его она сама, так что подсунуть текст через
    // данные нельзя. Держим подписи отдельно, по разделам, и проставляем после
    // отрисовки, находя карточку по её же card_data.
    var labels = {};

    // Данные приезжают уже после того, как активность отрисовалась, поэтому
    // одного события мало: проставляем и по нему, и сразу после отдачи
    // результатов, дав Lampa тик на отрисовку карточек.
    function scheduleLabels() {
        setTimeout(applyLabels, 0);
        setTimeout(applyLabels, 500);
    }

    function applyLabels() {
        var active = Lampa.Activity.active();
        if (!active || active.source !== SOURCE || !active.activity) return;

        var root = active.activity.render();
        watchCards(root);

        if (active.component !== 'main') return labelCards(root, labels[active.url]);

        // На панели подписи у каждого ряда свои: карточка бывает в двух рядах
        // сразу, и у «Ирмы Веп» в «Не совпадает с Simkl» должно стоять, что
        // не совпало, а не «где остановился» из «Продолжить просмотр». Ряд
        // узнаём по заголовку — Lampa рисует его из title, который мы отдали.
        root.find('.items-line').each(function () {
            var url = panel_titles[$(this).find('.items-line__title').text()];
            if (url) labelCards($(this), rowLabels(url));
        });
    }

    // У рядов списков Simkl своих подписей нет — у начатого берём «где
    // остановился» из «Продолжить просмотр»
    function rowLabels(url) {
        var own = labels[url];
        if (String(url).indexOf('library:') !== 0) return own;

        return Object.assign({}, labels.unfinished || {}, own || {});
    }

    function labelCards(root, section) {
        if (!section) return;

        root.find('.card').each(function () {
            var data = this.card_data;
            var label = data && section[data.id];
            var age = $(this).find('.card__age');

            if (label && age.text() !== label) {
                $(this).addClass('simkl-card');
                age.text(label);
            }
        });
    }

    // Ряды панели дорисовывают карточки, когда до них докручивают, и
    // подгружают новые ряды снизу — следим за разметкой, а не ловим события
    function watchCards(root) {
        var node = root && root[0];
        if (!node || node.simkl_watched || typeof MutationObserver === 'undefined') return;

        var timer = null;

        node.simkl_watched = true;
        new MutationObserver(function () {
            if (timer) return;

            timer = setTimeout(function () {
                timer = null;
                applyLabels();
            }, 100);
        }).observe(node, { childList: true, subtree: true });
    }

    // Источник для родного category_full. Всё, что ему нужно, — метод list;
    // остальное наследуем от tmdb, чтобы карточка, открытая из грида, ходила
    // за деталями и сезонами ровно туда же, куда и всегда. Раздел приходит в
    // url активности, страница — в page: следующие страницы грид запрашивает
    // сам, когда до них докручивают.
    function buildSource() {
        return Object.assign({}, Lampa.Api.sources.tmdb, {
            // Панель — родной экран main: ряды он берёт отсюда частями, по
            // мере прокрутки, а «Ещё» у ряда открывает category_full с его url
            main: function (params, oncomplite, onerror) {
                if (!configured() || !token()) {
                    onerror();
                    return null;
                }

                var parts = panelParts();

                function load(loaded, empty) {
                    Lampa.Api.partNext(parts, 4, loaded, empty);
                }

                load(oncomplite, onerror);
                return load;
            },

            list: function (params, oncomplite, onerror) {
                if (!configured() || !token()) return onerror();

                var url = params.url;
                var page = Number(params.page) || 1;

                loadEntries(url, function (entries) {
                    var slice = entries.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);
                    if (!slice.length) return onerror();

                    collect(url, slice, function (results) {
                        oncomplite({
                            results: results,
                            page: page,
                            total_pages: Math.ceil(entries.length / PAGE_SIZE)
                        });
                        scheduleLabels();
                    }, onerror);
                }, onerror);
            }
        });
    }

    // Родному гриду нужны карточки TMDB, а Simkl отдаёт только свои id и
    // английские названия. Собираем карточки по id — очередью, чтобы не
    // выстрелить двадцатью запросами разом.
    function collect(url, slice, done, fail) {
        var results = [];
        var waiting = slice.length;
        var section = labels[url] || (labels[url] = {});

        function next() {
            if (--waiting) return;

            var ready_list = results.filter(Boolean);
            if (ready_list.length) done(ready_list);
            else fail();
        }

        slice.forEach(function (item, index) {
            // Рекомендации TMDB приходят уже с карточкой
            var get = item.card
                ? function (method, id, callback) { callback(item.card); }
                : tmdbCard;

            get(item.method, item.tmdb, function (card) {
                if (!card) return next();

                // Порядок важен — он и есть сортировка, — поэтому кладём по
                // индексу, а не по мере возвращения ответов.
                results[index] = card;

                resolveLabel(item, card, function (label) {
                    if (label) section[card.id] = label;
                    next();
                });
            });
        });
    }

    // Подпись бывает готовой строкой, функцией от карточки или функцией,
    // которой нужен ещё запрос, — тогда она отвечает через callback
    function resolveLabel(item, card, done) {
        if (typeof item.label !== 'function') return done(item.label);
        if (item.label.length > 1) return item.label(card, done);

        done(item.label(card));
    }

    function openSection(url, title) {
        Lampa.Activity.push({ component: 'category_full', source: SOURCE, url: url, title: title, page: 1 });
    }

    // Ряд панели: первые двадцать карточек раздела. Пустой ряд Lampa не
    // рисует сама — достаточно ответить ничем.
    // Ряд панели: первые двадцать карточек раздела, в заголовке — сколько
    // в нём всего. «Ещё» Lampa рисует только при total_pages > 1, а он нужен
    // у каждого ряда — открыть раздел гридом, — поэтому страниц у ряда не
    // меньше двух. Грид считает страницы сам, по настоящему числу записей.
    // Пустой ряд Lampa не рисует — достаточно ответить ничем.
    // Заголовок ряда → его раздел: по нему applyLabels узнаёт ряд
    var panel_titles = {};

    function panelRow(url, title) {
        return function (call) {
            loadEntries(url, function (entries) {
                var slice = entries.slice(0, PAGE_SIZE);
                if (!slice.length) return call();

                collect(url, slice, function (results) {
                    var full = title + ' (' + entries.length + ')';
                    panel_titles[full] = url;

                    call({
                        title: full,
                        results: results,
                        url: url,
                        source: SOURCE,
                        page: 1,
                        total_pages: Math.max(2, Math.ceil(entries.length / PAGE_SIZE))
                    });
                    scheduleLabels();
                }, function () { call(); });
            }, function () { call(); });
        };
    }

    // Просмотренное и брошенное — плитками-папками, как категории в родном
    // «Избранном»: три постера и число. Это родной модуль карточки Folder,
    // маску ему даёт Lampa.Maker. Подпись папка берёт из перевода
    // menu_<media>, поэтому media у плитки своё, и перевод регистрируем сами.
    function panelFolders(call) {
        var folders = [];

        LIBRARY_TYPES.forEach(function (group) {
            ARCHIVE_STATUSES.forEach(function (status) {
                folders.push({
                    url: 'library:' + group.type + ':' + status,
                    media: 'simkl_' + group.type + '_' + status,
                    title: t(group.title) + ' · ' + listName(status)
                });
            });
        });

        var translations = {};
        folders.forEach(function (folder) {
            // Подпись уже на нужном языке — отдаём её под языком Lampa, каким бы он ни был
            var texts = { ru: folder.title, en: folder.title, uk: folder.title, be: folder.title, ro: folder.title };
            texts[Lampa.Storage.get('language', 'ru')] = folder.title;
            translations['menu_' + folder.media] = texts;
        });
        Lampa.Lang.add(translations);

        var module = Lampa.Maker.module('Card').only('Folder', 'Callback');
        var tiles = [];
        var waiting = folders.length;

        function finish() {
            if (--waiting) return;

            tiles = tiles.filter(Boolean);
            if (!tiles.length) return call();

            call({ title: t('archive'), results: tiles, total_pages: 1 });
        }

        folders.forEach(function (folder, index) {
            loadEntries(folder.url, function (entries) {
                if (!entries.length) return finish();

                // Постеры для плитки — первые три карточки, дальше пустышки:
                // число на папке — это длина results
                collect(folder.url, entries.slice(0, 3), function (cards) {
                    var results = cards.slice();
                    while (results.length < entries.length) results.push({});

                    tiles[index] = {
                        results: results,
                        media: folder.media,
                        simkl_folder: { url: folder.url, title: folder.title },
                        params: { module: module }
                    };
                    finish();
                }, finish);
            }, finish);
        });
    }

    // Клик по любой карточке на экране main открывает full — плитке
    // папки его не переопределить. Поэтому такой переход подменяем на грид
    // её раздела.
    function followFolders() {
        var push = Lampa.Activity.push;

        Lampa.Activity.push = function (params) {
            var folder = params && params.component === 'full' && params.card && params.card.simkl_folder;
            if (folder) return openSection(folder.url, folder.title);

            return push.apply(this, arguments);
        };
    }

    function panelParts() {
        var parts = [panelRow('unfinished', t('continue'))];

        LIBRARY_TYPES.forEach(function (group) {
            ACTIVE_STATUSES[group.type].forEach(function (status) {
                parts.push(panelRow('library:' + group.type + ':' + status, t(group.title) + ' · ' + listName(status)));
            });
        });

        parts.push(panelRow('mismatch', t('mismatch')));

        PANEL_RECS.forEach(function (row) { parts.push(panelRow(row.url, t(row.title))); });

        // Просмотренное и брошенное — в самом низу, под рекомендациями
        parts.push(panelFolders);

        return parts;
    }

    function openPanel() {
        if (!configured()) return Lampa.Noty.show(t('no_client_id'));

        // После подключения панель сама не открывается: она перехватила бы
        // фокус, пока человек ещё дожимает подтверждение на телефоне.
        if (!token()) return startPinAuth();

        Lampa.Activity.push({ component: 'main', source: SOURCE, url: '', title: 'Simkl', page: 1 });
    }

    function addMenuItem() {
        var list = document.querySelector('.menu .menu__list');
        if (!list || document.getElementById(MENU_ID)) return;

        var item = $(
            '<li class="menu__item selector" id="' + MENU_ID + '">' +
            '<div class="menu__ico">' + ICON + '</div>' +
            '<div class="menu__text">Simkl</div>' +
            '</li>'
        );

        // hover:enter покрывает и пульт, и мышь: вешать сюда ещё и click —
        // значит открыть экран дважды
        item.on('hover:enter', openPanel);

        $(list).append(item);
    }

    // --- Настройки -------------------------------------------------------

    // Строку состояния у кнопки приходится держать самим: Lampa рисует
    // значение только для параметров, которые сама же и хранит.
    var auth_field = null;

    function authLabel() {
        if (!configured()) return t('st_no_client');
        return token() ? t('st_connected') : t('st_disconnected');
    }

    function updateAuthLabel() {
        if (auth_field) auth_field.find('.settings-param__value').text(authLabel());
    }

    function addSettings() {
        Lampa.SettingsApi.addComponent({ component: 'simkl', name: 'Simkl', icon: ICON });

        Lampa.SettingsApi.addParam({
            component: 'simkl',
            param: { name: 'simkl_auth', type: 'button' },
            field: {
                name: t('set_account'),
                description: t('set_account_d')
            },
            onRender: function (item) {
                auth_field = item;
                setTimeout(updateAuthLabel, 0);
            },
            onChange: function () {
                if (!configured()) return Lampa.Noty.show(t('no_client_id'));

                if (token()) {
                    forgetToken();
                    Lampa.Noty.show(t('disconnected_noty'));
                    updateAuthLabel();
                } else {
                    startPinAuth(updateAuthLabel);
                }
            }
        });

        Lampa.SettingsApi.addParam({
            component: 'simkl',
            param: { name: LINE_KEY, type: 'trigger', default: true },
            field: {
                name: t('set_line'),
                description: t('set_line_d')
            }
        });

        Lampa.SettingsApi.addParam({
            component: 'simkl',
            param: { name: BUTTON_KEY, type: 'trigger', default: true },
            field: {
                name: t('set_button'),
                description: t('set_button_d')
            }
        });

        Lampa.SettingsApi.addParam({
            component: 'simkl',
            param: { name: COMMENTS_KEY, type: 'trigger', default: true },
            field: {
                name: t('set_comments'),
                description: t('set_comments_d')
            }
        });

        Lampa.SettingsApi.addParam({
            component: 'simkl',
            param: { name: 'simkl_export', type: 'button' },
            field: {
                name: t('set_sync'),
                description: t('set_sync_d')
            },
            onChange: function () {
                exportFavorites(true, function () { syncSequels(true); });
            }
        });

        Lampa.SettingsApi.addParam({
            component: 'simkl',
            param: { name: AUTOMARK_KEY, type: 'trigger', default: true },
            field: {
                name: t('set_automark'),
                description: t('set_automark_d')
            }
        });
    }

    function startPlugin() {
        manifest.description = t('description');
        loadCache();
        loadCards();
        loadAnimeTmdb();
        loadParts();
        loadRecs();
        addSettings();
        startAutomark();
        startTorrentMenu();
        startMarks();
        scheduleExport();
        followFolders();

        if (!configured()) {
            console.warn('Simkl: не задан CLIENT_ID, плагин ничего не покажет');
        }

        Lampa.Api.sources[SOURCE] = buildSource();

        // Подписи со следующей серией проставляем, когда грид уже отрисован.
        // А при возврате на уже открытую карточку перечитываем статус: full
        // при этом повторно не приходит, а статус мог измениться, пока были
        // на другом экране, — например, фильм отметился в конце просмотра,
        // запущенного из «Онлайн».
        Lampa.Listener.follow('activity', function (e) {
            if (e.type === 'complite') applyLabels();

            if (e.type === 'start' && e.component === 'full') {
                var ctx = Core.currentCard();
                if (ctx) refresh(ctx);
            }
        });

        // Lampa перерисовывает меню на старте и при смене профиля
        addMenuItem();
        setInterval(addMenuItem, 1000);

        Core.onFullCard(onCard);
        followFavorite();

        console.log('Simkl: plugin v' + manifest.version + ' ready');
    }

    Core.boot({
        flag: 'lampa_simkl_plugin',
        manifest: manifest,
        styles: { id: 'lampa-simkl-styles', css: STYLES },
        start: startPlugin
    });
})();

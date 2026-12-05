console.log('reading_list.js loaded');

// ==========================================
// Tag Filter System
// ==========================================

// Seeded from the buttons the server rendered active (the URL's ?tag=).
let activeTagFilters = new Set();

// #rlTags is a multi-select filter_bar (partials/filters.html): All clears
// the others, and the last tag switched off goes back to All.
function initTagFilters() {
    const group = document.getElementById('rlTags');
    if (!group || !window.CLU || !CLU.filterBar) return;
    activeTagFilters = new Set(CLU.filterValue(group));
    CLU.filterBar(group, {
        onChange: tags => {
            activeTagFilters = new Set(tags);
            applyTagFilters();
        },
    });
}

// A card's tag pill is a shortcut to the same Tags filter: it presses the
// matching #rlTags button, so the filter state has one owner. The grid is
// re-rendered by the filter, which also redraws the pill's pressed state.
document.addEventListener('click', e => {
    const pill = e.target.closest('.rl-tagpill');
    if (!pill) return;
    const group = document.getElementById('rlTags');
    if (!group) return;
    const btn = Array.from(group.querySelectorAll('[data-value]'))
        .find(b => b.getAttribute('data-value') === pill.dataset.tag);
    if (btn) btn.click();
});

// The server filters (a list must carry ALL active tags), sorts and pages;
// this asks for page 1 of the new filter. A selected list the new filter
// excludes is dropped, so a bulk delete never reaches a card you cannot see.
let tagFilterSeq = 0;
function applyTagFilters() {
    if (!readingListPager) return;
    const seq = ++tagFilterSeq;
    if (selectedListIds.size) {
        fetchMatchingListIds()
            .then(ids => {
                if (seq !== tagFilterSeq) return;
                const keep = new Set(ids.map(String));
                Array.from(selectedListIds).forEach(id => {
                    if (!keep.has(id)) selectedListIds.delete(id);
                });
                syncListCheckboxes();
                updateBulkBar();
            })
            .catch(err => {
                // Unknown which selected lists still match, so keep none
                // rather than risk deleting one the filter hides.
                console.error('Error updating selection:', err);
                if (seq !== tagFilterSeq) return;
                selectedListIds.clear();
                syncListCheckboxes();
                updateBulkBar();
                CLU.toast('Could not check the selection against the filter, so it was cleared', 'warning');
            });
    }
    readingListPager.load({ resetPage: true });
}

// ==========================================
// Pagination (same bar as /library)
// ==========================================
// Only the page on screen is in the DOM: /api/reading-lists/page renders
// it from the same partial as the first page.

let readingListPager = null;
const DEFAULT_LIST_SORT = 'date-desc';

function activeListSort() {
    const select = document.getElementById('rlSort');
    return (select && select.value) || DEFAULT_LIST_SORT;
}

// The Show filter (#rlShow): '', in-progress, not-started or finished.
function activeListShow() {
    const group = document.getElementById('rlShow');
    return (group && window.CLU && CLU.filterValue(group)) || '';
}

// The search box (?q=): the server matches it against list names.
function activeListQuery() {
    const box = document.getElementById('rlSearch');
    return box ? box.value.trim() : '';
}

function listFilterState() {
    return {
        q: activeListQuery(),
        tag: [...activeTagFilters],
        show: activeListShow(),
        sort: activeListSort() === DEFAULT_LIST_SORT ? '' : activeListSort(),
        // Folder being browsed ('' = top level); the server ignores it while a filter is on.
        folder: (document.querySelector('.reading-list-grid') || {dataset: {}}).dataset.folder || '',
    };
}

function fetchMatchingListIds() {
    const nav = document.getElementById('rlPagination');
    const p = new URLSearchParams();
    if (activeListQuery()) p.set('q', activeListQuery());
    activeTagFilters.forEach(t => p.append('tag', t));
    if (activeListShow()) p.set('show', activeListShow());
    const folder = listFilterState().folder;
    if (folder) p.set('folder', folder);
    return fetch(nav.dataset.idsEndpoint + '?' + p.toString(), { headers: { Accept: 'application/json' } })
        .then(r => {
            if (!r.ok) throw new Error('HTTP ' + r.status);
            return r.json();
        })
        .then(data => {
            if (!data.success) throw new Error(data.error || 'Failed to load list ids');
            return data.ids || [];
        });
}

// The toolbar's result count, worded like the server-rendered one.
function updateListCount(data, grid) {
    const el = document.getElementById('rlCount');
    if (!el || !window.CLU) return;
    const total = data.total || 0;
    // The server sends the unnarrowed total with every page; keep the grid's
    // copy current too, since Delete All reads it.
    if (typeof data.all_total === 'number') grid.dataset.totalLists = String(data.all_total);
    const allLists = parseInt(grid.dataset.totalLists, 10) || 0;
    // Narrowed to one page (or to nothing): "Showing 12 of 222 reading lists".
    const narrowed = activeListQuery() !== '' || activeTagFilters.size > 0 || activeListShow() !== ''
        || !!grid.dataset.hasFolders;
    if (total === 0 || (narrowed && (data.total_pages || 1) <= 1)) {
        CLU.setCount(el, { total: allLists, noun: 'reading lists', one: 'reading list', shown: total });
        return;
    }
    const start = ((data.page || 1) - 1) * (data.per_page || 0);
    const shown = grid.querySelectorAll('.reading-list-card').length;
    CLU.setCount(el, {
        total, noun: 'reading lists', one: 'reading list',
        first: start + 1, last: start + shown,
    });
}

// The no-matches state's button (rendered inside the grid): back to no
// search and All tags, page 1. "Clear search" only appears when no tag is on,
// so clearing both is right for either label. The sort is a view order, not a
// filter, and stays.
document.addEventListener('click', e => {
    if (!e.target.closest('#rlClearFilters')) return;
    const group = document.getElementById('rlTags');
    if (group && window.CLU) CLU.setFilterValue(group, []);
    activeTagFilters = new Set();
    const show = document.getElementById('rlShow');
    if (show && window.CLU) CLU.setFilterValue(show, '');
    const box = document.getElementById('rlSearch');
    if (box) box.value = '';
    applyTagFilters();
});

// Everything a freshly rendered card needs that its markup cannot carry.
function initListCards() {
    syncListCheckboxes();
    loadWantToReadState();
    updateBulkBar();
}

// The Show chips' counts and the header's "N in progress" follow each page
// load: reading a list moves it between them.
function updateShowCounts(counts) {
    if (!counts) return;
    document.querySelectorAll('#rlShow [data-value]').forEach(btn => {
        const n = counts[btn.dataset.value || 'all'];
        const el = btn.querySelector('.clu-filter-count');
        if (el && typeof n === 'number') el.textContent = CLU.formatCount(n);
    });
    const prog = document.getElementById('rlInProgress');
    if (prog && typeof counts['in-progress'] === 'number') prog.textContent = CLU.formatCount(counts['in-progress']);
}

document.addEventListener('DOMContentLoaded', () => {
    // Before the pager: its state() reads the active tags, and it writes
    // them to the URL as soon as it is created.
    initTagFilters();
    // The server answers the search, so wait for a pause in typing. It narrows
    // the selection the same way a tag change does.
    const searchBox = document.getElementById('rlSearch');
    if (searchBox && window.CLU) CLU.bindSearch(searchBox, () => applyTagFilters());
    const grid = document.querySelector('.reading-list-grid');
    const nav = document.getElementById('rlPagination');
    if (!grid || !nav || !window.CLU || !CLU.createServerPager) return;
    const perPageSelect = document.getElementById('rlPerPage');
    // The server's default (helpers/paging.py), never a copy of it here.
    const defaultPerPage = parseInt(nav.dataset.defaultPerPage, 10) || CLU.defaultPerPage(perPageSelect);
    readingListPager = CLU.createServerPager({
        endpoint: nav.dataset.endpoint,
        nav,
        perPageSelect,
        defaultPerPage,
        rememberAs: nav.dataset.perPageCookie,
        scrollTarget: document.getElementById('rlFilters') || grid,
        initial: {
            page: parseInt(nav.dataset.page, 10) || 1,
            perPage: parseInt(nav.dataset.perPage, 10) || defaultPerPage,
            totalPages: parseInt(nav.dataset.totalPages, 10) || 1,
        },
        state: listFilterState,
        onData: data => {
            grid.classList.remove('opacity-50');
            grid.innerHTML = data.html;
            updateListCount(data, grid);
            updateShowCounts(data.show_counts);
            initListCards();
        },
        // The tag chips may already show what failed to load; dim the cards
        // still on screen until a load lands.
        onError: err => {
            console.error('Error loading reading lists:', err);
            grid.classList.add('opacity-50');
            CLU.toast('Could not load reading lists, showing the previous results', 'error');
        },
    });
});



// ==========================================
// Sort System
// ==========================================

// #rlSort is a select_field; the server sorts, so a new order shows its
// page 1. #rlShow (a filter_bar) narrows like a tag does, selection included.
function initSortButtons() {
    const select = document.getElementById('rlSort');
    if (select) {
        select.addEventListener('change', () => {
            if (readingListPager) readingListPager.load({ resetPage: true });
        });
    }
    const show = document.getElementById('rlShow');
    if (show && window.CLU && CLU.filterBar) CLU.filterBar(show, { onChange: () => applyTagFilters() });
}

document.addEventListener('DOMContentLoaded', initSortButtons);

// The import modals' search boxes (search_input in reading_lists.html).
// The repository filter runs over rows already loaded, so at once; the
// Metron and ComicVine boxes ask a server, so after a pause in the typing.
function initModalSearches() {
    if (!window.CLU || !CLU.bindSearch) return;
    const byId = id => document.getElementById(id);
    CLU.bindSearch(byId('githubTreeFilter'), filterTree, { delay: 0 });
    CLU.bindSearch(byId('metronSearchInput'), searchMetronLists);
    CLU.bindSearch(byId('metronArcSearchInput'), searchMetronArcs);
    CLU.bindSearch(byId('cvArcSearchInput'), searchCVArcs);
}

document.addEventListener('DOMContentLoaded', initModalSearches);

// ==========================================
// Want to Read (dashboard bookmark)
// ==========================================
// Bookmarking a reading list puts it in the Want to Read section of Browse
// Library, and is also the opt-in that surfaces the list's next unread issue in
// On the Stack. The endpoints live under /api/favorites so Readers can use them.

// .want-to-read-toggle is the JS hook shared by both variants: the round
// overlay on the grid cards (.want-to-read-button) and the labelled button in
// the list detail header.
function _wantToReadButtons(listId) {
    return document.querySelectorAll(`.want-to-read-toggle[data-list-id="${listId}"]`);
}

function _paintWantToReadButton(button, marked) {
    const icon = button.querySelector('i');
    const label = button.querySelector('.want-to-read-label');
    const title = marked ? 'Remove from Want to Read' : 'Add to Want to Read';
    button.classList.toggle('marked', marked);
    button.setAttribute('aria-pressed', marked ? 'true' : 'false');
    if (icon) {
        icon.className = (marked ? 'bi bi-bookmark-fill' : 'bi bi-bookmark-plus')
            + (label ? ' me-1' : '');
    }
    if (label) label.textContent = marked ? 'In Want to Read' : 'Want to Read';
    button.title = title;
    button.setAttribute('aria-label', title);
}

// Seed the bookmark buttons from the server so they render in the right state
// on load. Silently leaves them unmarked if the fetch fails.
function loadWantToReadState() {
    const buttons = document.querySelectorAll('.want-to-read-toggle');
    if (!buttons.length) return;

    fetch('/api/favorites/to-read/reading-lists')
        .then(r => r.json())
        .then(data => {
            if (!data.success) return;
            const marked = new Set((data.lists || []).map(l => String(l.id)));
            buttons.forEach(btn => {
                if (marked.has(btn.dataset.listId)) _paintWantToReadButton(btn, true);
            });
        })
        .catch(err => console.error('Error loading Want to Read state:', err));
}

document.addEventListener('DOMContentLoaded', loadWantToReadState);

function toggleReadingListWantToRead(listId, name, button) {
    const marked = button.classList.contains('marked');
    const buttons = _wantToReadButtons(listId);

    // Optimistic update — reverted below if the request fails.
    buttons.forEach(btn => _paintWantToReadButton(btn, !marked));

    fetch('/api/favorites/to-read/reading-lists', {
        method: marked ? 'DELETE' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ list_id: listId })
    })
        .then(r => r.json())
        .then(data => {
            if (data.success) {
                CLU.toast(
                    marked
                        ? `${name} removed from Want to Read`
                        : `${name} added to Want to Read`,
                    'success'
                );
            } else {
                buttons.forEach(btn => _paintWantToReadButton(btn, marked));
                CLU.toast('Error: ' + (data.error || 'Unknown error'), 'error');
            }
        })
        .catch(err => {
            console.error('Error updating Want to Read:', err);
            buttons.forEach(btn => _paintWantToReadButton(btn, marked));
            CLU.toast('Failed to update Want to Read', 'error');
        });
}

// Toast notification system
let currentProgressToast = null;

// Progress and confirm toasts share the page's one container (base.html).
function getToastContainer() {
    return CLU.toastContainer();
}

function showProgressToast(message) {
    console.log(`[Progress] ${message}`);

    const toastContainer = getToastContainer();

    // Update existing progress toast or create new one
    if (currentProgressToast && currentProgressToast.parentNode) {
        const msgEl = currentProgressToast.querySelector('.progress-message');
        if (msgEl) {
            msgEl.textContent = message;
            console.log(`[Progress] Updated toast to: ${message}`);
        }
    } else {
        const toastHtml = `
            <div id="progress-toast" class="toast align-items-center text-white bg-primary border-0 show" role="alert">
                <div class="d-flex">
                    <div class="toast-body d-flex align-items-center">
                        <span class="spinner-border spinner-border-sm me-2 flex-shrink-0" role="status"></span>
                        <span class="progress-message">${message}</span>
                    </div>
                </div>
            </div>
        `;
        toastContainer.insertAdjacentHTML('beforeend', toastHtml);
        currentProgressToast = document.getElementById('progress-toast');
        console.log(`[Progress] Created new toast: ${message}`);
    }
}

function hideProgressToast() {
    if (currentProgressToast && currentProgressToast.parentNode) {
        currentProgressToast.remove();
        currentProgressToast = null;
    }
}

// ==========================================
// Confirmation modal
// ==========================================
// CLAUDE.md forbids native alert()/confirm()/prompt(). clu-delete.js is not
// loaded on either reading-list page and its helper is path-oriented anyway,
// so this is the purpose-built modal that rule points to. Built on demand and
// reused, so neither template needs a partial.
let _cluConfirmModal = null;

function confirmAction(message, onConfirm, options = {}) {
    const title = options.title || 'Are you sure?';
    const confirmText = options.confirmText || 'Confirm';
    const variant = options.variant || 'danger';

    let el = document.getElementById('readingListConfirmModal');
    if (!el) {
        el = document.createElement('div');
        el.id = 'readingListConfirmModal';
        el.className = 'modal fade';
        el.tabIndex = -1;
        el.innerHTML = `
            <div class="modal-dialog modal-dialog-centered">
                <div class="modal-content">
                    <div class="modal-header">
                        <h5 class="modal-title" id="readingListConfirmTitle"></h5>
                        <button type="button" class="btn-close" data-bs-dismiss="modal"></button>
                    </div>
                    <div class="modal-body" id="readingListConfirmBody"></div>
                    <div class="modal-footer">
                        <button type="button" class="btn btn-secondary" data-bs-dismiss="modal">Cancel</button>
                        <button type="button" class="btn" id="readingListConfirmBtn"></button>
                    </div>
                </div>
            </div>`;
        document.body.appendChild(el);
    }

    el.querySelector('#readingListConfirmTitle').textContent = title;
    el.querySelector('#readingListConfirmBody').textContent = message;

    // Replace the button to drop any handler left by a previous call.
    const oldBtn = el.querySelector('#readingListConfirmBtn');
    const btn = oldBtn.cloneNode(false);
    btn.id = 'readingListConfirmBtn';
    btn.className = `btn btn-${variant}`;
    btn.textContent = confirmText;
    oldBtn.replaceWith(btn);

    if (!_cluConfirmModal) {
        _cluConfirmModal = new bootstrap.Modal(el);
    }
    btn.addEventListener('click', () => {
        _cluConfirmModal.hide();
        onConfirm();
    });
    _cluConfirmModal.show();
}

// Poll for import task completion (progress is shown in the navbar ops-indicator)
function pollImportStatus(taskId, filename) {
    console.log(`[Poll] Starting to poll for task: ${taskId}`);
    const pollInterval = 2000;

    function checkStatus() {
        fetch(`/api/reading-lists/import-status/${taskId}`)
            .then(response => response.json())
            .then(data => {
                if (!data.success) {
                    CLU.toast('Import task not found', 'error');
                    return;
                }

                if (data.status === 'complete') {
                    if (data.existing) {
                        // Re-importing a list updates the one already there.
                        CLU.toast(`"${data.list_name}" was already imported. ${data.message}`, 'info', 8000);
                    } else {
                        CLU.toast(`Imported "${data.list_name}" (${data.processed} issues)`, 'success', 8000);
                    }
                    // Reload if still on the reading lists page
                    if (window.location.pathname === CLU.url('/reading-lists')) {
                        setTimeout(() => window.location.reload(), 2000);
                    }
                } else if (data.status === 'error') {
                    CLU.toast(`Import failed: ${data.message}`, 'error', 10000);
                } else {
                    setTimeout(checkStatus, pollInterval);
                }
            })
            .catch(error => {
                console.error('Error checking import status:', error);
                setTimeout(checkStatus, pollInterval * 2);
            });
    }

    checkStatus();
}

function extractListNameFromFilename(filename) {
    // Remove .cbl extension
    let name = filename.replace(/\.cbl$/i, '');
    // Extract just the list name - remove [Publisher] and (date) prefix
    // Pattern: [Publisher] (YYYY-MM) List Name
    const match = name.match(/\]\s*\([^)]+\)\s*(.+)$/);
    if (match) {
        return match[1].trim();
    }
    return name;
}

function uploadCBL() {
    console.log('uploadCBL called');
    const fileInput = document.getElementById('cblFile');
    const file = fileInput.files[0];
    if (!file) {
        CLU.toast('Please select a file', 'error');
        return;
    }

    // Show loading state
    const btn = document.getElementById('uploadBtn');
    const cancelBtn = document.getElementById('uploadCancelBtn');
    btn.disabled = true;
    cancelBtn.disabled = true;
    btn.querySelector('.btn-text').classList.add('d-none');
    btn.querySelector('.btn-loading').classList.remove('d-none');

    // Extract clean list name from filename
    const listName = extractListNameFromFilename(file.name);

    const formData = new FormData();
    formData.append('file', file);

    fetch('/api/reading-lists/upload', {
        method: 'POST',
        body: formData
    })
        .then(response => response.json())
        .then(data => {
            console.log('Upload response:', data);
            if (data.success) {
                if (data.background && data.task_id) {
                    // Close modal — progress shown in navbar ops-indicator
                    const modal = bootstrap.Modal.getInstance(document.getElementById('uploadCBLModal'));
                    if (modal) modal.hide();
                    CLU.toast(`Importing "${listName}" — track progress in the navbar`, 'info', 5000);
                    pollImportStatus(data.task_id, listName);
                } else {
                    window.location.reload();
                }
            } else {
                CLU.toast(data.message || 'Something went wrong', 'error');
            }
        })
        .catch(error => {
            console.error('Error:', error);
            CLU.toast('An error occurred during upload', 'error');
        })
        .finally(() => {
            // Reset loading state
            btn.disabled = false;
            cancelBtn.disabled = false;
            btn.querySelector('.btn-text').classList.remove('d-none');
            btn.querySelector('.btn-loading').classList.add('d-none');
        });
}

function extractListName(url) {
    // Extract and decode the filename from URL
    let filename = url.split('/').pop() || 'reading list';
    try {
        filename = decodeURIComponent(filename);
    } catch (e) {
        // If decoding fails, use as-is
    }
    // Remove .cbl extension
    filename = filename.replace(/\.cbl$/i, '');
    // Extract just the list name - remove [Publisher] and (date) prefix
    // Pattern: [Publisher] (YYYY-MM) List Name
    const match = filename.match(/\]\s*\([^)]+\)\s*(.+)$/);
    if (match) {
        return match[1].trim();
    }
    return filename;
}

function importGithub() {
    console.log('importGithub called');
    const urlInput = document.getElementById('githubUrl');
    const url = urlInput.value;
    if (!url) {
        CLU.toast('Please enter a URL', 'error');
        return;
    }

    // Show loading state
    const btn = document.getElementById('importBtn');
    const cancelBtn = document.getElementById('importCancelBtn');
    btn.disabled = true;
    cancelBtn.disabled = true;
    btn.querySelector('.btn-text').classList.add('d-none');
    btn.querySelector('.btn-loading').classList.remove('d-none');

    // Extract clean list name from URL for display
    const filename = extractListName(url);

    fetch('/api/reading-lists/import', {
        method: 'POST',
        headers: {
            'Content-Type': 'application/json'
        },
        body: JSON.stringify({ url: url })
    })
        .then(response => response.json())
        .then(data => {
            console.log('Import response:', data);
            if (data.success) {
                if (data.background && data.task_id) {
                    // Close modal — progress shown in navbar ops-indicator
                    const modal = bootstrap.Modal.getInstance(document.getElementById('importGithubModal'));
                    if (modal) modal.hide();
                    CLU.toast(`Importing "${filename}" — track progress in the navbar`, 'info', 5000);
                    pollImportStatus(data.task_id, filename);
                } else {
                    window.location.reload();
                }
            } else {
                CLU.toast(data.message || 'Something went wrong', 'error');
            }
        })
        .catch(error => {
            console.error('Error:', error);
            CLU.toast('An error occurred during import', 'error');
        })
        .finally(() => {
            // Reset loading state
            btn.disabled = false;
            cancelBtn.disabled = false;
            btn.querySelector('.btn-text').classList.remove('d-none');
            btn.querySelector('.btn-loading').classList.add('d-none');
        });
}

function deleteReadingList(id) {
    // Show confirmation toast instead of JS alert
    const toastContainer = getToastContainer();

    const toast = document.createElement('div');
    toast.className = 'toast align-items-center text-white bg-danger border-0 show';
    toast.setAttribute('role', 'alert');
    toast.innerHTML = `
        <div class="toast-body">
            <div class="mb-2">Delete this reading list?</div>
            <div class="d-flex gap-2">
                <button class="btn btn-warning btn-sm confirm-delete-btn">Delete</button>
                <button class="btn btn-light btn-sm cancel-delete-btn">Cancel</button>
            </div>
        </div>
    `;

    toast.querySelector('.cancel-delete-btn').addEventListener('click', function () {
        toast.classList.remove('show');
        setTimeout(() => toast.remove(), 300);
    });

    toast.querySelector('.confirm-delete-btn').addEventListener('click', function () {
        toast.classList.remove('show');
        setTimeout(() => toast.remove(), 300);
        confirmDelete(id);
    });

    toastContainer.appendChild(toast);
}

function dismissToast(toastId) {
    const el = document.getElementById(toastId);
    if (el) {
        el.classList.remove('show');
        setTimeout(() => el.remove(), 300);
    }
}

function confirmDelete(id) {
    fetch(`/api/reading-lists/${id}`, {
        method: 'DELETE'
    })
        .then(response => response.json())
        .then(data => {
            if (data.success) {
                // Animate the card out then reload
                const card = document.querySelector(`.reading-list-card[onclick*="list_id=${id}"]`);
                if (card) {
                    card.style.transition = 'opacity 0.3s, transform 0.3s';
                    card.style.opacity = '0';
                    card.style.transform = 'scale(0.95)';
                    setTimeout(() => window.location.reload(), 400);
                } else {
                    window.location.reload();
                }
            } else {
                CLU.toast('Error: ' + data.message, 'error');
            }
        })
        .catch(error => {
            console.error('Error:', error);
            CLU.toast('An error occurred while deleting', 'error');
        });
}

// ==========================================
// Bulk Select & Delete
// ==========================================

const selectedListIds = new Set();

function isSelectModeActive() {
    return document.body.classList.contains('reading-list-select-mode');
}

function toggleSelectMode() {
    const enabling = !isSelectModeActive();
    document.body.classList.toggle('reading-list-select-mode', enabling);

    const toggleBtn = document.getElementById('toggleSelectModeBtn');
    if (toggleBtn) toggleBtn.classList.toggle('active', enabling);

    // Always clear selection state when toggling, in either direction
    selectedListIds.clear();
    document.querySelectorAll('.list-select-cb').forEach(cb => { cb.checked = false; });
    document.querySelectorAll('.reading-list-card.selected').forEach(c => c.classList.remove('selected'));
    updateBulkBar();
}

function onListCheckboxChange(cb) {
    const id = cb.dataset.listId;
    const card = cb.closest('.reading-list-card');
    if (cb.checked) {
        selectedListIds.add(id);
        card?.classList.add('selected');
    } else {
        selectedListIds.delete(id);
        card?.classList.remove('selected');
    }
    updateBulkBar();
}

function updateBulkBar() {
    const bar = document.getElementById('readingListBulkActionBar');
    const count = document.getElementById('readingListBulkCount');
    if (!bar || !count) return;

    if (isSelectModeActive()) {
        bar.style.display = 'block';
        const n = selectedListIds.size;
        // Bulk delete reaches every selected list; say how many are off-screen.
        const offPage = selectedListsOffPage();
        count.textContent = `${n} list${n === 1 ? '' : 's'} selected` +
            (offPage ? ` (${offPage} on other pages)` : '');
    } else {
        bar.style.display = 'none';
    }
}

// Selected lists that are not on the page on screen.
function selectedListsOffPage() {
    const onPage = new Set(Array.from(document.querySelectorAll('.list-select-cb'))
        .map(cb => cb.dataset.listId));
    return Array.from(selectedListIds).filter(id => !onPage.has(id)).length;
}

// Tick the cards of this page that are in the selection (a page swap
// renders them unticked).
function syncListCheckboxes() {
    document.querySelectorAll('.list-select-cb').forEach(cb => {
        const on = selectedListIds.has(cb.dataset.listId);
        cb.checked = on;
        cb.closest('.reading-list-card')?.classList.toggle('selected', on);
    });
}

// "Select All" means every list matching the tag filter, on every page --
// only this page is in the DOM, so the ids come from the server.
function selectAllVisibleLists() {
    if (!readingListPager) return;
    // A tag change while this is in flight makes its answer stale.
    const seq = tagFilterSeq;
    fetchMatchingListIds()
        .then(ids => {
            if (seq !== tagFilterSeq) return;
            ids.forEach(id => selectedListIds.add(String(id)));
            syncListCheckboxes();
            updateBulkBar();
        })
        .catch(err => {
            console.error('Error selecting lists:', err);
            CLU.toast('Could not select every matching list', 'error');
        });
}

function clearListSelection() {
    selectedListIds.clear();
    syncListCheckboxes();
    updateBulkBar();
}

function bulkDeleteSelected() {
    if (selectedListIds.size === 0) {
        CLU.toast('No lists selected', 'warning');
        return;
    }

    const count = selectedListIds.size;
    const offPage = selectedListsOffPage();
    const toastContainer = getToastContainer();
    const toast = document.createElement('div');
    toast.className = 'toast align-items-center text-white bg-danger border-0 show';
    toast.setAttribute('role', 'alert');
    toast.innerHTML = `
        <div class="toast-body">
            <div class="mb-2">Delete ${count} selected reading list${count === 1 ? '' : 's'}?${offPage ? ` ${offPage} of them ${offPage === 1 ? 'is' : 'are'} on other pages.` : ''}</div>
            <div class="d-flex gap-2">
                <button class="btn btn-warning btn-sm confirm-bulk-delete-btn">Delete</button>
                <button class="btn btn-light btn-sm cancel-bulk-delete-btn">Cancel</button>
            </div>
        </div>
    `;
    toast.querySelector('.cancel-bulk-delete-btn').addEventListener('click', function () {
        toast.classList.remove('show');
        setTimeout(() => toast.remove(), 300);
    });
    toast.querySelector('.confirm-bulk-delete-btn').addEventListener('click', function () {
        toast.classList.remove('show');
        setTimeout(() => toast.remove(), 300);
        sendBulkDelete({ ids: Array.from(selectedListIds).map(id => parseInt(id, 10)) });
    });
    toastContainer.appendChild(toast);
}

function openBulkTagModal() {
    if (selectedListIds.size === 0) {
        CLU.toast('No lists selected', 'warning');
        return;
    }
    document.getElementById('bulkTagCount').textContent = selectedListIds.size;
    document.getElementById('bulkTagAdd').value = '';
    document.getElementById('bulkTagRemove').value = '';
    fetch('/api/reading-lists/tags').then(r => r.json()).then(d => {
        document.getElementById('bulkTagOptions').innerHTML = '';
        (d.tags || []).forEach(t => {
            const o = document.createElement('option');
            o.value = t;
            document.getElementById('bulkTagOptions').appendChild(o);
        });
    }).catch(() => {});
    bootstrap.Modal.getOrCreateInstance(document.getElementById('bulkTagModal')).show();
}

function applyBulkTags() {
    const split = id => document.getElementById(id).value.split(',').map(t => t.trim()).filter(Boolean);
    const add = split('bulkTagAdd');
    const remove = split('bulkTagRemove');
    if (!add.length && !remove.length) {
        CLU.toast('Enter tags to add or remove', 'warning');
        return;
    }
    const btn = document.getElementById('bulkTagApply');
    btn.disabled = true;
    fetch('/api/reading-lists/bulk-tags', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ids: Array.from(selectedListIds).map(id => parseInt(id, 10)), add, remove })
    })
        .then(r => r.json())
        .then(d => {
            if (!d.success) { CLU.toast(d.message || 'Failed to update tags', 'error'); return; }
            CLU.toast(d.message, 'success');
            bootstrap.Modal.getInstance(document.getElementById('bulkTagModal')).hide();
            setTimeout(() => window.location.reload(), 600);
        })
        .catch(() => CLU.toast('An error occurred', 'error'))
        .finally(() => { btn.disabled = false; });
}

// ==========================================
// Folders
// ==========================================
let folderModalId = null;     // null = creating
let moveTarget = null;        // {kind: 'lists' | 'folder', id}

function postJson(url, method, body) {
    return fetch(url, { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body || {}) })
        .then(r => r.json().then(d => ({ ok: r.ok, ...d })));
}

function currentFolderId() {
    const f = document.querySelector('.reading-list-grid')?.dataset.folder;
    return f ? parseInt(f, 10) : null;
}

function openFolderModal(id, name) {
    folderModalId = id || null;
    document.getElementById('folderModalLabel').textContent = id ? 'Rename folder' : 'New folder';
    document.getElementById('folderName').value = name || '';
    const modal = document.getElementById('folderModal');
    bootstrap.Modal.getOrCreateInstance(modal).show();
    modal.addEventListener('shown.bs.modal', () => document.getElementById('folderName').focus(), { once: true });
}

function saveFolder(e) {
    e.preventDefault();
    const name = document.getElementById('folderName').value.trim();
    if (!name) return;
    const req = folderModalId
        ? postJson('/api/reading-lists/folders/' + folderModalId, 'PATCH', { name })
        : postJson('/api/reading-lists/folders', 'POST', { name, parent_id: currentFolderId() });
    req.then(d => {
        if (!d.success) { CLU.toast(d.message || 'Could not save the folder', 'error'); return; }
        window.location.reload();
    }).catch(() => CLU.toast('An error occurred', 'error'));
}

function deleteFolder(id) {
    postJson('/api/reading-lists/folders/' + id, 'DELETE').then(d => {
        if (!d.success) { CLU.toast(d.message || 'Could not delete the folder', 'error'); return; }
        window.location.reload();
    }).catch(() => CLU.toast('An error occurred', 'error'));
}

// Folder ids the move picker must not offer for a moved folder: itself and its subtree.
function folderSubtree(id) {
    const out = new Set([id]);
    let grew = true;
    while (grew) {
        grew = false;
        window.RL_FOLDERS.forEach(f => {
            if (f.parent_id && out.has(f.parent_id) && !out.has(f.id)) { out.add(f.id); grew = true; }
        });
    }
    return out;
}

function openMoveModal(kind, id) {
    if (kind === 'lists' && selectedListIds.size === 0) {
        CLU.toast('No lists selected', 'warning');
        return;
    }
    moveTarget = { kind, id };
    const banned = kind === 'folder' ? folderSubtree(id) : new Set();
    const select = document.getElementById('moveTarget');
    select.innerHTML = '';
    const add = (value, label, depth) => {
        const o = document.createElement('option');
        o.value = value;
        o.textContent = '\u00a0\u00a0'.repeat(depth) + label;
        select.appendChild(o);
    };
    add('', 'Top level (no folder)', 0);
    const walk = (parent, depth) => window.RL_FOLDERS
        .filter(f => (f.parent_id || null) === parent && !banned.has(f.id))
        .forEach(f => { add(String(f.id), f.name, depth); walk(f.id, depth + 1); });
    walk(null, 1);
    bootstrap.Modal.getOrCreateInstance(document.getElementById('moveModal')).show();
}

function applyMove() {
    const target = document.getElementById('moveTarget').value;
    const folderId = target ? parseInt(target, 10) : null;
    const req = moveTarget.kind === 'folder'
        ? postJson('/api/reading-lists/folders/' + moveTarget.id, 'PATCH', { parent_id: folderId })
        : postJson('/api/reading-lists/move', 'POST',
            { ids: Array.from(selectedListIds).map(id => parseInt(id, 10)), folder_id: folderId });
    req.then(d => {
        if (!d.success) { CLU.toast(d.message || 'Could not move', 'error'); return; }
        window.location.reload();
    }).catch(() => CLU.toast('An error occurred', 'error'));
}

function confirmDeleteAll() {
    // Every list, not just this page's cards.
    const grid = document.querySelector('.reading-list-grid');
    const total = grid ? (parseInt(grid.dataset.totalLists, 10) || 0) : 0;
    if (total === 0) {
        CLU.toast('No reading lists to delete', 'warning');
        return;
    }

    const toastContainer = getToastContainer();
    const toast = document.createElement('div');
    toast.className = 'toast align-items-center text-white bg-danger border-0 show';
    toast.setAttribute('role', 'alert');
    toast.innerHTML = `
        <div class="toast-body">
            <div class="mb-2"><strong>Delete ALL ${total} reading list${total === 1 ? '' : 's'}?</strong></div>
            <div class="small mb-2">This cannot be undone.</div>
            <div class="d-flex gap-2">
                <button class="btn btn-warning btn-sm confirm-delete-all-btn">Delete All</button>
                <button class="btn btn-light btn-sm cancel-delete-all-btn">Cancel</button>
            </div>
        </div>
    `;
    toast.querySelector('.cancel-delete-all-btn').addEventListener('click', function () {
        toast.classList.remove('show');
        setTimeout(() => toast.remove(), 300);
    });
    toast.querySelector('.confirm-delete-all-btn').addEventListener('click', function () {
        toast.classList.remove('show');
        setTimeout(() => toast.remove(), 300);
        sendBulkDelete({ all: true });
    });
    toastContainer.appendChild(toast);
}

function sendBulkDelete(payload) {
    fetch('/api/reading-lists/bulk-delete', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
    })
        .then(response => response.json())
        .then(data => {
            const deletedCount = (data.deleted || []).length;
            const failedCount = (data.failed || []).length;
            if (data.success) {
                CLU.toast(`Deleted ${deletedCount} reading list${deletedCount === 1 ? '' : 's'}`, 'success');
            } else if (deletedCount > 0) {
                CLU.toast(`Deleted ${deletedCount}, failed ${failedCount}`, 'warning');
            } else {
                CLU.toast(data.message || 'Bulk delete failed', 'error');
            }
            setTimeout(() => window.location.reload(), 600);
        })
        .catch(error => {
            console.error('Error:', error);
            CLU.toast('An error occurred during bulk delete', 'error');
        });
}

// Intercept card clicks while in select mode so the card's link does not
// open the list and the click toggles the checkbox instead.
document.addEventListener('DOMContentLoaded', function () {
    const grid = document.querySelector('.reading-list-grid');
    if (!grid) return;
    grid.addEventListener('click', function (e) {
        if (!isSelectModeActive()) return;
        // The card's menu and Want to Read keep working in select mode.
        if (e.target.closest('.rl-menu, .rl-wtr')) return;
        // Clicks directly on the checkbox/input wrapper are handled by the input itself.
        if (e.target.closest('.card-select-checkbox')) return;

        const card = e.target.closest('.reading-list-card');
        if (!card) return;
        e.preventDefault();
        e.stopPropagation();
        const cb = card.querySelector('.list-select-cb');
        if (cb) {
            cb.checked = !cb.checked;
            onListCheckboxChange(cb);
        }
    }, true); // capture phase to beat the inline onclick
});

function cropCover(filePath) {
    fetch('/crop-cover', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ target: filePath })
    })
        .then(response => response.json())
        .then(data => {
            if (data.success) {
                window.location.reload();
            } else {
                CLU.toast('Crop failed: ' + (data.error || data.message || 'unknown error'), 'error');
            }
        })
        .catch(error => {
            console.error('Error:', error);
            CLU.toast('An error occurred while cropping', 'error');
        });
}

function toggleHighlight(entryId, highlight) {
    fetch(`/api/reading-lists/${LIST_ID}/highlight`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ entry_id: entryId, highlight })
    })
        .then(response => response.json())
        .then(data => {
            if (data.success) {
                window.location.reload();
            } else {
                CLU.toast(data.message, 'error');
            }
        })
        .catch(() => CLU.toast('An error occurred', 'error'));
}

// The issue's folder is its series folder; the server resolves that to the page.
function openIssueSeriesPage(filePath) {
    const folder = filePath.substring(0, filePath.lastIndexOf('/'));
    fetch('/api/series/for-folder?path=' + encodeURIComponent(folder))
        .then(r => r.json())
        .then(d => {
            if (d.success && d.url) window.location.href = d.url;
            else CLU.toast(d.error || 'No series page for this issue', 'warning');
        })
        .catch(() => CLU.toast('Could not open the series page', 'error'));
}

function setAsThumbnail(filePath) {
    fetch(`/api/reading-lists/${LIST_ID}/thumbnail`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ file_path: filePath })
    })
        .then(response => response.json())
        .then(data => {
            if (data.success) {
                CLU.toast('Thumbnail updated', 'success');
            } else {
                CLU.toast('Failed to update thumbnail: ' + data.message, 'error');
            }
        })
        .catch(error => {
            console.error('Error:', error);
            CLU.toast('An error occurred', 'error');
        });
}

// ==========================================
// Inline Title Editing
// ==========================================

// The card menu's Rename: edit the title link in place.
function renameListCard(listId) {
    const link = document.querySelector(`.rl-card[data-list-id="${listId}"] .rl-t a`);
    if (link) editTitle(listId, link);
}

function editTitle(listId, element) {
    const currentName = element.textContent.trim();
    const input = document.createElement('input');
    input.type = 'text';
    input.value = currentName;
    input.className = 'form-control form-control-sm';
    input.setAttribute('aria-label', 'List name');

    // Prevent clicks on input from navigating to the card link
    input.addEventListener('click', (e) => e.stopPropagation());

    // Store original element reference
    const originalElement = element.cloneNode(true);

    element.replaceWith(input);
    input.focus();
    input.select();

    let saved = false;

    function saveTitle() {
        if (saved) return;
        saved = true;

        const newName = input.value.trim();
        if (newName && newName !== currentName) {
            fetch(`/api/reading-lists/${listId}/name`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ name: newName })
            })
                .then(r => r.json())
                .then(data => {
                    if (data.success) {
                        originalElement.textContent = newName;
                        CLU.toast('Title updated', 'success');
                    } else {
                        CLU.toast('Failed to update title', 'error');
                    }
                })
                .catch(() => {
                    CLU.toast('Error updating title', 'error');
                });
        }
        originalElement.textContent = newName || currentName;
        input.replaceWith(originalElement);
    }

    function cancelEdit() {
        if (saved) return;
        saved = true;
        input.replaceWith(originalElement);
    }

    input.addEventListener('blur', saveTitle);
    input.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') {
            e.preventDefault();
            saveTitle();
        }
        if (e.key === 'Escape') {
            e.preventDefault();
            cancelEdit();
        }
    });
}

// ==========================================
// Tags Modal
// ==========================================

const PREDEFINED_TAGS = ['Event', 'Marvel', 'DC', 'Reading Order', 'Crossover'];
const TAG_ICONS = {
    'Marvel': 'bi-lightning-fill',
    'DC': 'bi-shield-fill',
    'Event': 'bi-calendar-event-fill',
    'Reading Order': 'bi-list-ol',
    'Crossover': 'bi-arrows-move'
};

let currentListIdForTags = null;
let selectedTagsSet = new Set();
let allExistingTags = [];
let descriptionModal = null;

// The stored description is sanitized HTML; the editor shows it as text.
function descriptionToText(html) {
    const withBreaks = (html || '')
        .replace(/<br\s*\/?>/gi, '\n')
        .replace(/<\/p>\s*<p[^>]*>/gi, '\n\n');
    return (new DOMParser().parseFromString(withBreaks, 'text/html').body.textContent || '').trim();
}

function openDescriptionModal() {
    const cur = document.getElementById('rlDesc');
    document.getElementById('descriptionInput').value = cur ? descriptionToText(cur.innerHTML) : '';
    if (!descriptionModal) {
        descriptionModal = new bootstrap.Modal(document.getElementById('descriptionModal'));
    }
    descriptionModal.show();
    setTimeout(() => document.getElementById('descriptionInput').focus(), 300);
}

function saveDescription() {
    const btn = document.getElementById('saveDescriptionBtn');
    btn.disabled = true;
    fetch(`/api/reading-lists/${LIST_ID}/description`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ description: document.getElementById('descriptionInput').value })
    })
    .then(r => r.json())
    .then(data => {
        if (data.success) {
            location.reload();
        } else {
            btn.disabled = false;
            CLU.toast(data.message || 'Something went wrong', 'error');
        }
    })
    .catch(err => {
        console.error('Error saving description:', err);
        btn.disabled = false;
        CLU.toast('An error occurred', 'error');
    });
}

let tagsModal = null;

function openTagsModal(listId, currentTags = []) {
    currentListIdForTags = listId;
    selectedTagsSet = new Set(currentTags || []);

    // Fetch all existing tags for autocomplete
    fetch('/api/reading-lists/tags')
        .then(r => r.json())
        .then(data => {
            allExistingTags = data.tags || [];
            renderPredefinedTags();
        })
        .catch(() => {
            allExistingTags = [];
            renderPredefinedTags();
        });

    renderSelectedTags();

    // Clear input and set up handlers
    const tagInput = document.getElementById('tagInput');
    if (tagInput) tagInput.value = '';
    hideSuggestions();
    setupTagInputHandlers();

    if (!tagsModal) {
        tagsModal = new bootstrap.Modal(document.getElementById('tagsModal'));
    }
    tagsModal.show();
}

function renderSelectedTags() {
    const container = document.getElementById('selectedTags');
    if (!container) return;

    container.innerHTML = '';
    selectedTagsSet.forEach(tag => {
        const pill = document.createElement('span');
        pill.className = 'tag-pill';
        pill.innerHTML = `
            <i class="bi ${TAG_ICONS[tag] || 'bi-tag-fill'}"></i>
            ${CLU.escapeHtml(tag)}
            <span class="remove-tag">
                <i class="bi bi-x"></i>
            </span>
        `;
        pill.querySelector('.remove-tag').addEventListener('click', () => removeTag(tag));
        container.appendChild(pill);
    });
}

function renderPredefinedTags() {
    const container = document.getElementById('predefinedTags');
    if (!container) return;

    // Combine predefined and existing tags, remove duplicates
    const allTags = [...new Set([...PREDEFINED_TAGS, ...allExistingTags])];

    container.innerHTML = '';
    allTags.forEach(tag => {
        if (!selectedTagsSet.has(tag)) {
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.className = 'btn btn-outline-secondary btn-sm';
            btn.innerHTML = `<i class="bi ${TAG_ICONS[tag] || 'bi-tag'}"></i> ${tag}`;
            btn.onclick = () => addTag(tag);
            container.appendChild(btn);
        }
    });
}

function addTag(tag) {
    tag = tag.trim();
    if (tag && !selectedTagsSet.has(tag)) {
        selectedTagsSet.add(tag);
        renderSelectedTags();
        renderPredefinedTags();
    }
    // Clear input
    const tagInput = document.getElementById('tagInput');
    if (tagInput) tagInput.value = '';
    hideSuggestions();
}

function removeTag(tag) {
    selectedTagsSet.delete(tag);
    renderSelectedTags();
    renderPredefinedTags();
}

function saveTags() {
    fetch(`/api/reading-lists/${currentListIdForTags}/tags`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ tags: Array.from(selectedTagsSet) })
    })
        .then(r => r.json())
        .then(data => {
            if (data.success) {
                tagsModal.hide();
                CLU.toast('Tags updated', 'success');
                location.reload();
            } else {
                CLU.toast('Failed to update tags: ' + data.message, 'error');
            }
        })
        .catch(error => {
            console.error('Error:', error);
            CLU.toast('Error saving tags', 'error');
        });
}

function showSuggestions(suggestions) {
    const container = document.getElementById('tagSuggestions');
    if (!container) return;

    container.innerHTML = '';
    suggestions.forEach(tag => {
        const item = document.createElement('a');
        item.href = '#';
        item.className = 'list-group-item list-group-item-action';
        item.innerHTML = `<i class="bi ${TAG_ICONS[tag] || 'bi-tag'} me-2"></i>${tag}`;
        item.onclick = (e) => {
            e.preventDefault();
            addTag(tag);
        };
        container.appendChild(item);
    });
}

function hideSuggestions() {
    const container = document.getElementById('tagSuggestions');
    if (container) container.innerHTML = '';
}

// Set up tag input event handlers (called when modal opens)
function setupTagInputHandlers() {
    const tagInput = document.getElementById('tagInput');
    if (!tagInput || tagInput.dataset.handlersAttached) return;
    tagInput.dataset.handlersAttached = 'true';

    tagInput.addEventListener('input', function (e) {
        let value = e.target.value;

        // Check for comma - add tag when comma is typed
        if (value.includes(',')) {
            const parts = value.split(',');
            parts.forEach((part, index) => {
                const tag = part.trim();
                if (tag && index < parts.length - 1) {
                    // Add all complete tags (before the last comma)
                    addTag(tag);
                }
            });
            // Keep only the part after the last comma
            e.target.value = parts[parts.length - 1];
            value = e.target.value;
        }

        const query = value.toLowerCase().trim();
        if (!query) {
            hideSuggestions();
            return;
        }

        const allTags = [...new Set([...PREDEFINED_TAGS, ...allExistingTags])];
        const suggestions = allTags.filter(t =>
            t.toLowerCase().includes(query) && !selectedTagsSet.has(t)
        );

        if (suggestions.length > 0) {
            showSuggestions(suggestions);
        } else {
            hideSuggestions();
        }
    });

    tagInput.addEventListener('keydown', function (e) {
        if (e.key === 'Enter') {
            e.preventDefault();
            const value = e.target.value.trim();
            if (value) {
                addTag(value);
            }
        }
    });
}

// Hide suggestions when clicking outside
document.addEventListener('click', function (e) {
    if (!e.target.closest('#tagInput') && !e.target.closest('#tagSuggestions')) {
        hideSuggestions();
    }
});

// Mapping Logic
let currentEntryId = null;
let selectedFilePath = null;
let mapModal = null;
// The entry the Map Issue modal is for, sent with every search so the server
// can rank this issue of this series, in the right year, first.
let mapHints = null;

function openMapModal(entryId, series, number, volume, year, issueYear) {
    if (reorderMode) return;
    currentEntryId = entryId;
    selectedFilePath = null;
    // `year` is the issue's year in a CBL but the volume's start year in a
    // Metron or ComicVine import, which store the issue's own in issue_year.
    mapHints = {
        series: series || '', number: number || '', volume: volume || '',
        year: year || '', issue_year: issueYear || '',
    };
    document.getElementById('mapTargetName').textContent = `${series} #${number}`;

    const input = document.getElementById('fileSearchInput');
    input.value = '';

    document.getElementById('searchResults').innerHTML = '';
    document.getElementById('confirmMapBtn').disabled = true;

    if (!mapModal) {
        mapModal = new bootstrap.Modal(document.getElementById('mapFileModal'));
    }
    mapModal.show();

    // The server builds the term with the automatic matcher's own code, so it
    // is cleaned exactly as the renamer cleans filenames.
    const params = new URLSearchParams({
        series: series || '', number: number || '', volume: volume || '', year: year || ''
    });
    fetch(`/api/reading-lists/search-term?${params}`)
        .then(response => response.json())
        .then(data => data.term || '')
        .catch(() => `${series} ${number}`)
        .then(term => {
            // Stale reply for a modal the user has since re-opened on another entry
            if (currentEntryId !== entryId) return;
            input.value = term;
            searchFiles();
        });
}

// The file pickers' "nothing found": the button empties the box and the results.
function fileSearchNoMatches(inputId, resultsDiv) {
    const input = document.getElementById(inputId);
    return CLU.noMatches({
        noun: 'files', query: input ? input.value : '', compact: true,
        onClear: () => {
            if (input) { input.value = ''; input.focus(); }
            resultsDiv.replaceChildren();
        },
    });
}

function searchFiles(retryWithoutFirstWord = false) {
    let query = document.getElementById('fileSearchInput').value;
    if (!query) return;

    // If retrying, remove the first word (e.g., "The Flash 094" -> "Flash 094")
    if (retryWithoutFirstWord) {
        const words = query.split(' ');
        if (words.length > 1) {
            query = words.slice(1).join(' ');
            console.log(`[Search] Retrying without first word: "${query}"`);
        } else {
            // Only one word, can't retry
            return;
        }
    }

    const resultsDiv = document.getElementById('searchResults');
    resultsDiv.innerHTML = '<div class="text-center p-3"><div class="spinner-border text-primary" role="status"></div></div>';

    const searchParams = new URLSearchParams({ q: query, ...(mapHints || {}) });
    fetch(`/api/reading-lists/search-file?${searchParams}`)
        .then(response => response.json())
        .then(results => {
            resultsDiv.innerHTML = '';
            if (results.length === 0) {
                // If no results and haven't tried without first word yet, retry
                if (!retryWithoutFirstWord) {
                    const words = document.getElementById('fileSearchInput').value.split(' ');
                    if (words.length > 1) {
                        console.log('[Search] No results, trying without first word...');
                        searchFiles(true);
                        return;
                    }
                }
                resultsDiv.replaceChildren(fileSearchNoMatches('fileSearchInput', resultsDiv));
                return;
            }

            results.forEach(file => {
                const item = document.createElement('div');
                item.className = 'list-group-item list-group-item-action search-result-item';
                const fitBadge = file.fit === 'match'
                    ? '<span class="badge text-bg-success ms-2">Best match</span>'
                    : file.fit === 'year_mismatch'
                        ? '<span class="badge text-bg-warning ms-2">Different year</span>'
                        : '';
                if (file.fit === 'year_mismatch') item.classList.add('opacity-75');
                item.innerHTML = `
                <div class="d-flex flex-column w-100">
                    <div class="d-flex w-100 justify-content-between">
                        <h6 class="mb-1 text-truncate">${CLU.escapeHtml(file.name)}${fitBadge}</h6>
                        <small class="text-muted">${CLU.escapeHtml(file.path.split('/').slice(-2, -1)[0] || '')}</small>
                    </div>
                    <small class="text-info-emphasis text-break font-monospace">${CLU.escapeHtml(file.path)}</small>
                </div>
            `;
                item.onclick = () => selectFile(file.path, item);
                resultsDiv.appendChild(item);
            });
        })
        .catch(error => {
            console.error('Error:', error);
            resultsDiv.innerHTML = '<div class="text-danger p-3">Error searching files</div>';
        });

    // Add enter key listener
    const input = document.getElementById('fileSearchInput');
    input.onkeypress = function (e) {
        if (e.keyCode === 13) {
            searchFiles();
        }
    };
}

function selectFile(path, element) {
    selectedFilePath = path;

    // UI update
    document.querySelectorAll('.search-result-item').forEach(el => el.classList.remove('active'));
    element.classList.add('active');

    document.getElementById('confirmMapBtn').disabled = false;
}

function confirmMapping() {
    if (!currentEntryId || !selectedFilePath) return;

    fetch(`/api/reading-lists/${LIST_ID}/map`, {
        method: 'POST',
        headers: {
            'Content-Type': 'application/json'
        },
        body: JSON.stringify({
            entry_id: currentEntryId,
            file_path: selectedFilePath
        })
    })
        .then(response => response.json())
        .then(data => {
            if (data.success) {
                location.reload();
            } else {
                CLU.toast(data.message || 'Something went wrong', 'error');
            }
        })
        .catch(error => {
            console.error('Error:', error);
            CLU.toast('An error occurred', 'error');
        });
}

function clearMapping() {
    confirmAction(
        'Clear the mapping for this issue? It will show as unmatched until you map it again.',
        doClearMapping,
        { title: 'Clear Mapping', confirmText: 'Clear Mapping', variant: 'danger' }
    );
}

function doClearMapping() {
    selectedFilePath = null; // Send null to clear

    fetch(`/api/reading-lists/${LIST_ID}/map`, {
        method: 'POST',
        headers: {
            'Content-Type': 'application/json'
        },
        body: JSON.stringify({
            entry_id: currentEntryId,
            file_path: null
        })
    })
        .then(response => response.json())
        .then(data => {
            if (data.success) {
                location.reload();
            } else {
                CLU.toast(data.message || 'Something went wrong', 'error');
            }
        })
        .catch(error => {
            console.error('Error:', error);
            CLU.toast('An error occurred', 'error');
        });
}

// ==========================================
// Create New List
// ==========================================
function createNewList() {
    const nameInput = document.getElementById('newListName');
    const name = nameInput ? nameInput.value.trim() : '';
    if (!name) {
        CLU.toast('Please enter a name', 'error');
        return;
    }

    fetch('/api/reading-lists/create', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: name })
    })
    .then(r => r.json())
    .then(data => {
        if (data.success) {
            window.location.href = CLU.url('/reading-lists/' + data.list_id);
        } else {
            CLU.toast(data.message || 'Something went wrong', 'error');
        }
    })
    .catch(err => {
        console.error('Error creating list:', err);
        CLU.toast('An error occurred', 'error');
    });
}

// ==========================================
// Remove Entry from List
// ==========================================
function removeEntry(entryId) {
    confirmAction(
        'Remove this issue from the reading list?',
        () => doRemoveEntry(entryId),
        { title: 'Remove Issue', confirmText: 'Remove', variant: 'danger' }
    );
}

function doRemoveEntry(entryId) {
    fetch(`/api/reading-lists/${LIST_ID}/entry/${entryId}`, {
        method: 'DELETE'
    })
    .then(r => r.json())
    .then(data => {
        if (data.success) {
            // The in-library and missing counts move too, so reload.
            CLU.toast('Entry removed', 'success');
            setTimeout(() => location.reload(), 600);
        } else {
            CLU.toast('Failed to remove entry: ' + data.message, 'error');
        }
    })
    .catch(err => {
        console.error('Error removing entry:', err);
        CLU.toast('An error occurred', 'error');
    });
}

// ==========================================
// Add Issue to List (from detail view)
// ==========================================
let addIssueModal = null;
// Pick order: each entry is a search-result row; the array order is the add order.
let addQueue = [];
let addResults = [];
let addAnchor = -1;
let addPosition = 'end';

function addCoverUrl(path) {
    // %27: encodeURIComponent leaves ' alone, which would end the CSS url('...') string.
    return `/api/thumbnail?path=${encodeURIComponent(path).replace(/'/g, '%27')}`;
}

function addSelectable() {
    return addResults.filter(f => f.type !== 'directory' && !f.in_list);
}

function openAddIssueModal() {
    addQueue = [];
    addResults = [];
    addAnchor = -1;
    addPosition = 'end';
    document.getElementById('addIssueSearchInput').value = '';
    document.getElementById('addIssueResults').innerHTML = '';
    renderAddQueue();
    syncAddPosition();

    if (!addIssueModal) {
        addIssueModal = new bootstrap.Modal(document.getElementById('addIssueModal'));
    }
    addIssueModal.show();
    setTimeout(() => document.getElementById('addIssueSearchInput').focus(), 300);
}

function toggleAddFile(file, shift) {
    const sel = addSelectable();
    const idx = sel.findIndex(f => f.path === file.path);
    if (shift && addAnchor >= 0 && idx >= 0) {
        const [lo, hi] = [Math.min(addAnchor, idx), Math.max(addAnchor, idx)];
        sel.slice(lo, hi + 1).forEach(f => {
            if (!addQueue.some(q => q.path === f.path)) addQueue.push(f);
        });
    } else {
        const at = addQueue.findIndex(q => q.path === file.path);
        if (at >= 0) addQueue.splice(at, 1); else addQueue.push(file);
        addAnchor = idx;
    }
    renderAddResults();
    renderAddQueue();
}

function renderAddResults() {
    const grid = document.getElementById('addIssueResults');
    const frag = document.createDocumentFragment();
    addResults.filter(f => f.type !== 'directory').forEach(file => {
        const pos = addQueue.findIndex(q => q.path === file.path);
        const on = pos >= 0;
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'add-issue-card' + (file.in_list ? ' off' : on ? ' on' : '');
        btn.disabled = !!file.in_list;
        btn.setAttribute('aria-pressed', on ? 'true' : 'false');
        btn.setAttribute('aria-label', file.name + (file.in_list ? ', already in list' : on ? ', queued as ' + (pos + 1) : ''));
        btn.innerHTML = `<span class="add-issue-cover" style="background-image:url('${CLU.escapeHtml(addCoverUrl(file.path))}')">`
            + (on ? `<span class="add-issue-badge">${pos + 1}</span>` : '')
            + (file.in_list ? '<span class="add-issue-in">In list</span>' : '')
            + `</span><span class="add-issue-name" title="${CLU.escapeHtml(file.name)}">${CLU.escapeHtml(file.name)}</span>`;
        btn.addEventListener('click', e => toggleAddFile(file, e.shiftKey));
        frag.appendChild(btn);
    });
    grid.replaceChildren(frag);
    document.getElementById('addIssueCount').textContent =
        `${grid.children.length} results, ${addQueue.length} selected`;
}

function moveAddQueued(i, d) {
    const j = i + d;
    if (j < 0 || j >= addQueue.length) return;
    [addQueue[i], addQueue[j]] = [addQueue[j], addQueue[i]];
    renderAddResults();
    renderAddQueue();
}

function renderAddQueue() {
    const box = document.getElementById('addIssueQueue');
    const n = addQueue.length;
    box.replaceChildren();
    if (!n) {
        box.innerHTML = '<div class="list-group-item add-issue-empty text-body-secondary small">Click covers to queue them. The number is the add order; Shift-click picks a range.</div>';
    }
    addQueue.forEach((file, i) => {
        const row = document.createElement('div');
        row.className = 'list-group-item';
        row.innerHTML = `<span class="fw-semibold text-end">${i + 1}</span>
            <span class="add-issue-qthumb" style="background-image:url('${CLU.escapeHtml(addCoverUrl(file.path))}')"></span>
            <span class="text-truncate small" title="${CLU.escapeHtml(file.name)}">${CLU.escapeHtml(file.name)}</span>
            <span class="d-flex">
                <button type="button" class="btn btn-sm btn-link" data-act="up" aria-label="Move up"${i === 0 ? ' disabled' : ''}><i class="bi bi-arrow-up" aria-hidden="true"></i></button>
                <button type="button" class="btn btn-sm btn-link" data-act="down" aria-label="Move down"${i === n - 1 ? ' disabled' : ''}><i class="bi bi-arrow-down" aria-hidden="true"></i></button>
                <button type="button" class="btn btn-sm btn-link" data-act="rm" aria-label="Remove"><i class="bi bi-x-lg" aria-hidden="true"></i></button>
            </span>`;
        row.querySelector('[data-act=up]').onclick = () => moveAddQueued(i, -1);
        row.querySelector('[data-act=down]').onclick = () => moveAddQueued(i, 1);
        row.querySelector('[data-act=rm]').onclick = () => { addQueue.splice(i, 1); renderAddResults(); renderAddQueue(); };
        box.appendChild(row);
    });
    const btn = document.getElementById('confirmAddIssueBtn');
    btn.disabled = !n;
    btn.textContent = n ? `Add ${n} issue${n === 1 ? '' : 's'}` : 'Add issues';
    const cnt = document.getElementById('addIssueCount');
    if (cnt && addResults.length) {
        cnt.textContent = `${addResults.filter(f => f.type !== 'directory').length} results, ${n} selected`;
    }
}

function syncAddPosition() {
    document.querySelectorAll('.add-issue-pos').forEach(b => {
        const on = b.dataset.pos === addPosition;
        b.classList.toggle('active', on);
        b.setAttribute('aria-pressed', on ? 'true' : 'false');
    });
}

function searchFilesForAdd() {
    const query = document.getElementById('addIssueSearchInput').value;
    if (!query) return;

    const resultsDiv = document.getElementById('addIssueResults');
    resultsDiv.innerHTML = '<div class="text-center p-3"><div class="spinner-border text-primary" role="status"></div></div>';

    fetch(`/api/reading-lists/search-file?q=${encodeURIComponent(query)}&list_id=${encodeURIComponent(LIST_ID)}`)
        .then(r => r.json())
        .then(results => {
            addResults = results.filter(f => f.type !== 'directory');
            addAnchor = -1;
            if (!addResults.length) {
                resultsDiv.replaceChildren(fileSearchNoMatches('addIssueSearchInput', resultsDiv));
                return;
            }
            renderAddResults();
        })
        .catch(err => {
            console.error('Error searching:', err);
            resultsDiv.innerHTML = '<div class="text-danger p-3">Error searching files</div>';
        });
}

document.addEventListener('DOMContentLoaded', () => {
    const addInput = document.getElementById('addIssueSearchInput');
    if (!addInput) return;
    addInput.addEventListener('keypress', (e) => {
        if (e.key === 'Enter') searchFilesForAdd();
    });
    document.getElementById('addIssueSelectAll').addEventListener('click', () => {
        addSelectable().forEach(f => {
            if (!addQueue.some(q => q.path === f.path)) addQueue.push(f);
        });
        renderAddResults();
        renderAddQueue();
    });
    document.getElementById('addIssueClear').addEventListener('click', () => {
        addQueue = [];
        renderAddResults();
        renderAddQueue();
    });
    document.querySelectorAll('.add-issue-pos').forEach(b => b.addEventListener('click', () => {
        addPosition = b.dataset.pos;
        syncAddPosition();
    }));
});

function confirmAddIssue() {
    if (!addQueue.length) return;
    const btn = document.getElementById('confirmAddIssueBtn');
    btn.disabled = true;

    fetch(`/api/reading-lists/${LIST_ID}/add-entries`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ file_paths: addQueue.map(f => f.path), position: addPosition })
    })
    .then(r => r.json())
    .then(data => {
        if (data.success) {
            location.reload();
        } else {
            btn.disabled = false;
            CLU.toast(data.message || 'Something went wrong', 'error');
        }
    })
    .catch(err => {
        console.error('Error adding issues:', err);
        btn.disabled = false;
        CLU.toast('An error occurred', 'error');
    });
}

// ==========================================
// A list's page: filters, grid/list view, reorder
// ==========================================
// Every entry is in the DOM (#rlItems, one .rl-it each, in reading order), so
// the filters, the reading-order bar and Up next all work on the page as it
// is, plus the read set from /api/issues-read-paths. Nothing is fetched.
let sortableInstance = null;
let reorderMode = false;
let rlIssueFilter = '';
// The Role filter (prologue / core / tie_in / epilogue). It narrows the grid,
// Up next and the reader's next issue alike, so Read walks the core story only.
let rlRoleFilter = '';
const RL_ROLE_LABELS = { prologue: 'Prologue', core: 'Core', tie_in: 'Tie-In', epilogue: 'Epilogue' };

function rlRoleKeeps(li) {
    return reorderMode || !rlRoleFilter || li.dataset.role === rlRoleFilter;
}
const RL_VIEW_KEY = 'cluReadingListView';

function rlItems() {
    return Array.from(document.querySelectorAll('#rlItems > .rl-it'));
}

function rlItemPath(li) {
    const cover = li.querySelector('.book-cover[data-file-path]');
    return cover ? cover.dataset.filePath : null;
}

function rlIsRead(li) {
    const path = rlItemPath(li);
    return !!path && readIssuesSet.has(path);
}

// Hide what the Show filter and the search leave out. Reorder shows every
// issue: moving one among a filtered few would be guesswork.
function applyIssueFilters() {
    const items = rlItems();
    if (!items.length) return;
    const box = document.getElementById('rlIssueSearch');
    const q = !reorderMode && box ? box.value.trim().toLowerCase() : '';
    const f = reorderMode ? '' : rlIssueFilter;
    let shown = 0;
    items.forEach(li => {
        const own = !!rlItemPath(li);
        const keep = (!f || (f === 'own' && own) || (f === 'miss' && !own)
                      || (f === 'unread' && own && !rlIsRead(li)))
            && rlRoleKeeps(li)
            && (!q || `${li.dataset.series} #${li.dataset.issue}`.toLowerCase().includes(q));
        li.hidden = !keep;
        if (keep) shown++;
    });
    CLU.setCount(document.getElementById('rlIssueCount'),
        { total: items.length, noun: 'issues', one: 'issue', shown });

    const empty = document.getElementById('rlIssuesEmpty');
    if (!empty) return;
    if (shown) { empty.replaceChildren(); return; }
    if (f === 'miss' && !q && !rlRoleFilter) {
        empty.replaceChildren(CLU.emptyState({
            icon: 'bi-check2-circle', title: 'Nothing is missing',
            message: 'Every issue in this list is in your library.', compact: true
        }));
        return;
    }
    empty.replaceChildren(CLU.noMatches({
        noun: 'issues', query: q, filtered: !!f || !!rlRoleFilter, compact: true,
        onClear: () => {
            if (box) box.value = '';
            const group = document.getElementById('rlIssueShow');
            if (group) CLU.setFilterValue(group, '');
            rlIssueFilter = '';
            setRoleFilter('');
        }
    }));
}

function setRoleFilter(value) {
    rlRoleFilter = value;
    const group = document.getElementById('rlRoleShow');
    if (group && CLU.filterValue && CLU.filterValue(group) !== value) CLU.setFilterValue(group, value);
    buildReadingListEntries();
    refreshReadState();
}

// The Role row shows only the roles the list uses, with their counts, and
// disappears when it uses none. A role that empties while picked stays shown.
function refreshRoleCounts() {
    const row = document.getElementById('rlRoleRow');
    const group = document.getElementById('rlRoleShow');
    if (!row || !group) return;
    const items = rlItems();
    let used = 0;
    group.querySelectorAll('[data-value]').forEach(btn => {
        const role = btn.dataset.value;
        const n = role ? items.filter(li => li.dataset.role === role).length : items.length;
        const count = btn.querySelector('.clu-filter-count');
        if (count) count.textContent = CLU.formatCount(n);
        if (role) {
            btn.hidden = !n && role !== rlRoleFilter;
            if (n) used++;
        }
    });
    row.hidden = !used && !rlRoleFilter;
}

// Set by hand: the server flags it as the user's, so a sync keeps it.
function setEntryRole(li, role) {
    return li ? setEntriesRole([li], role) : Promise.resolve(false);
}

function setEntriesRole(lis, role) {
    return fetch(`/api/reading-lists/${LIST_ID}/roles`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ entry_ids: lis.map(li => parseInt(li.dataset.entryId, 10)), role })
    })
        .then(r => r.json())
        .then(data => {
            if (!data.success) throw new Error(data.message || 'Failed');
            lis.forEach(li => showEntryRole(li, role));
            refreshRoleCounts();
            buildReadingListEntries();
            refreshReadState();
            return true;
        })
        .catch(err => {
            console.error('Error setting role:', err);
            CLU.toast('Could not set the role', 'error');
            return false;
        });
}

function showEntryRole(li, role) {
            li.dataset.role = role || '';
            const label = RL_ROLE_LABELS[role];
            const name = `${li.dataset.series} #${li.dataset.issue}`;
            const pill = li.querySelector('button.rl-role');
            if (pill) {
                pill.dataset.r = role || 'none';
                pill.textContent = label || 'Set role';
                pill.setAttribute('aria-label', `Role of ${name}: ${label || 'none'}. Change`);
            }
            li.querySelectorAll('[data-set-role]').forEach(b => {
                b.setAttribute('aria-checked', (b.dataset.setRole || null) === role ? 'true' : 'false');
            });
            const src = li.querySelector('.rl-role-src');
            if (src) src.textContent = 'Role in this list';
}

// Select issues: tick issues (or press their cards), then Set role.
let rlSelecting = false;

function rlPicked() {
    return rlItems().filter(li => li.querySelector('.rl-pick')?.checked);
}

function updateIssueSelect() {
    const n = rlPicked().length;
    const count = document.getElementById('rlSelectCount');
    if (count) count.textContent = `${n} issue${n === 1 ? '' : 's'} selected`;
    const btn = document.getElementById('rlSelectRoleBtn');
    if (btn) btn.disabled = !n;
    rlItems().forEach(li => li.classList.toggle('picked', !!li.querySelector('.rl-pick')?.checked));
}

function toggleIssueSelect() {
    rlSelecting = !rlSelecting;
    if (rlSelecting && reorderMode) toggleReorderMode();
    document.body.classList.toggle('rl-issue-select', rlSelecting);
    const bar = document.getElementById('rlSelectBar');
    if (bar) bar.hidden = !rlSelecting;
    document.querySelectorAll('.rl-pick').forEach(cb => { cb.checked = false; });
    const btn = document.getElementById('rlSelectToggleBtn');
    if (btn) btn.innerHTML = `<i class="bi bi-check2-square me-2" aria-hidden="true"></i>${rlSelecting ? 'Stop selecting' : 'Select issues'}`;
    updateIssueSelect();
}

function selectShownIssues() {
    rlItems().forEach(li => {
        const cb = li.querySelector('.rl-pick');
        if (cb && !li.hidden) cb.checked = true;
    });
    updateIssueSelect();
}

function clearIssueSelection() {
    document.querySelectorAll('.rl-pick').forEach(cb => { cb.checked = false; });
    updateIssueSelect();
}

function setIssueView(view) {
    const list = document.getElementById('rlItems');
    if (!list) return;
    const asList = view === 'list';
    list.classList.toggle('rl-rows', asList);
    list.classList.toggle('rl-ig', !asList);
    document.querySelectorAll('#rlViewToggle [data-view]').forEach(btn => {
        const on = btn.dataset.view === view;
        btn.classList.toggle('active', on);
        btn.setAttribute('aria-pressed', on ? 'true' : 'false');
    });
}

function storedIssueView() {
    try { return localStorage.getItem(RL_VIEW_KEY) || 'grid'; } catch (e) { return 'grid'; }
}

// "No. 9" on every issue, and the reading-order bar, follow the order.
function renumberItems() {
    rlItems().forEach((li, i) => {
        li.querySelectorAll('.rl-num, .rl-pos').forEach(el => { el.textContent = String(i + 1); });
    });
}

// Everything that depends on what is read: the header's "N read", the bar's
// filled cells, each issue's tick and status, the Unread count and Up next.
function refreshReadState() {
    const items = rlItems();
    if (!items.length) return;
    let read = 0;
    let owned = 0;
    let next = null;
    items.forEach(li => {
        const path = rlItemPath(li);
        const isRead = rlIsRead(li);
        if (path) owned++;
        if (isRead) read++;
        if (path && !isRead && !next && rlRoleKeeps(li)) next = li;
        // The sticker's book is always there, as on Library: open, then filled
        // (and the sticker green, in collection.css) once read.
        const icon = li.querySelector('.read-icon');
        if (icon) {
            icon.classList.toggle('bi-book-fill', isRead);
            icon.classList.toggle('bi-book', !isRead);
        }
        const label = li.querySelector('.read-label');
        if (label) label.hidden = !isRead;
        const dateText = li.querySelector('.set-read-date-text');
        if (dateText) dateText.textContent = isRead ? 'Update read date' : 'Set read date';
        const st = li.querySelector('.rl-st-text');
        if (st) st.textContent = isRead ? 'Read' : (path ? 'In library' : 'Missing');
    });

    const run = document.getElementById('rlRun');
    if (run) {
        run.replaceChildren(...items.map(li => {
            const cell = document.createElement('i');
            cell.className = rlIsRead(li) ? 'r' : (rlItemPath(li) ? 'o' : 'm');
            return cell;
        }));
    }

    const stats = document.getElementById('rlStats');
    if (stats) {
        let stat = document.getElementById('rlReadStat');
        if (!stat) {
            stat = document.createElement('span');
            stat.className = 'clu-stat';
            stat.id = 'rlReadStat';
            stats.appendChild(stat);
        }
        stat.hidden = read === 0;
        stat.innerHTML = `<span class="clu-stat-value">${CLU.formatCount(read)}</span> read`;
    }

    const unread = document.querySelector('#rlIssueShow [data-value="unread"] .clu-filter-count');
    if (unread) unread.textContent = CLU.formatCount(owned - read);

    renderUpNext(next, items.length, owned);
    applyIssueFilters();
}

// Up next: the first unread issue in the library, in reading order. Read
// opens the existing reader, whose Continue overlay walks on through the list.
function renderUpNext(next, total, owned) {
    const box = document.getElementById('rlUpNext');
    if (!box) return;
    const page = document.getElementById('rlPage');
    // For a Reader it is the page's one primary action; a Clerk's is Add Issue.
    const primary = page && page.dataset.canManage !== '1';
    if (!next) {
        const title = !owned ? 'Nothing from this list is in your library yet'
            : (owned === total ? 'You have read every issue' : 'Every issue in your library is read');
        box.innerHTML = `<i class="bi bi-check2-circle" aria-hidden="true"></i><div><b></b>${owned && owned < total
            ? '<span class="rl-sub">The rest are missing.</span>' : ''}</div>`;
        box.querySelector('b').textContent = title;
        return;
    }
    const cover = next.querySelector('.book-cover[data-file-path]');
    const pos = rlItems().indexOf(next) + 1;
    box.innerHTML = `<span class="rl-thumb" aria-hidden="true"></span>
        <div><b></b><span class="rl-sub">No. ${pos} of ${total}</span></div>
        <button type="button" class="btn btn-sm ${primary ? 'btn-primary' : 'btn-outline-secondary'}">
            <i class="bi bi-book me-1" aria-hidden="true"></i>Read</button>`;
    box.querySelector('.rl-thumb').style.backgroundImage = cover.style.backgroundImage;
    box.querySelector('b').textContent = `Up next: ${next.dataset.series} #${next.dataset.issue}`;
    box.querySelector('button').addEventListener('click', () => openReadingListComic(cover.dataset.filePath));
}

function saveOrder() {
    const entryIds = rlItems().map(li => parseInt(li.dataset.entryId, 10));
    renumberItems();
    refreshReadState();
    buildReadingListEntries();
    return fetch(`/api/reading-lists/${LIST_ID}/reorder`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ entry_ids: entryIds })
    })
        .then(r => r.json())
        .then(data => {
            if (!data.success) CLU.toast('Failed to save order', 'error');
        })
        .catch(err => {
            console.error('Error reordering:', err);
            CLU.toast('Failed to save order', 'error');
        });
}

// Reorder switches to the list view; Done (or Reorder again) leaves it and
// puts the view the user had back.
function toggleReorderMode() {
    if (!reorderMode && rlSelecting) toggleIssueSelect();
    reorderMode = !reorderMode;
    const list = document.getElementById('rlItems');
    const bar = document.getElementById('rlReorderBar');
    if (!list) return;
    list.classList.toggle('reorder-mode', reorderMode);
    if (bar) bar.hidden = !reorderMode;
    setIssueView(reorderMode ? 'list' : storedIssueView());
    document.querySelectorAll('#rlViewToggle .btn, #rlIssueShow .btn, #rlRoleShow .btn, #rlIssueSearch')
        .forEach(el => { el.disabled = reorderMode; });
    if (sortableInstance) sortableInstance.option('disabled', !reorderMode);
    const btn = document.getElementById('reorderToggleBtn');
    if (btn) btn.innerHTML = `<i class="bi bi-arrows-move me-2" aria-hidden="true"></i>${reorderMode ? 'Stop reordering' : 'Reorder'}`;
    applyIssueFilters();
    if (reorderMode && bar) bar.querySelector('button').focus();
}

// Move up / Move down: the keyboard's way to reorder.
function moveItem(li, step) {
    const items = rlItems();
    const i = items.indexOf(li);
    const j = i + step;
    if (j < 0 || j >= items.length) return;
    if (step < 0) items[j].before(li); else items[j].after(li);
    items.forEach(x => x.classList.remove('moved'));
    li.classList.add('moved');
    li.querySelector(`[data-move="${step}"]`)?.focus();
    saveOrder();
    CLU.toast(`${li.dataset.series} #${li.dataset.issue} is now ${j + 1} of ${items.length}`, 'info');
}

document.addEventListener('DOMContentLoaded', () => {
    const list = document.getElementById('rlItems');
    if (!list) return;

    setIssueView(storedIssueView());
    document.querySelectorAll('#rlViewToggle [data-view]').forEach(btn => {
        btn.addEventListener('click', () => {
            try { localStorage.setItem(RL_VIEW_KEY, btn.dataset.view); } catch (e) { /* private mode */ }
            setIssueView(btn.dataset.view);
        });
    });
    const group = document.getElementById('rlIssueShow');
    if (group && CLU.filterBar) {
        CLU.filterBar(group, { onChange: value => { rlIssueFilter = value || ''; applyIssueFilters(); } });
    }
    const search = document.getElementById('rlIssueSearch');
    if (search && CLU.bindSearch) CLU.bindSearch(search, applyIssueFilters, { delay: 0 });
    const roles = document.getElementById('rlRoleShow');
    if (roles && CLU.filterBar) CLU.filterBar(roles, { onChange: value => setRoleFilter(value || '') });
    refreshRoleCounts();
    list.addEventListener('click', e => {
        const pick = e.target.closest('[data-set-role]');
        if (pick) setEntryRole(pick.closest('.rl-it'), pick.dataset.setRole || null);
    });
    // While selecting, pressing a card ticks it instead of opening the reader
    // or a menu. Capture runs before the cover's own onclick.
    list.addEventListener('click', e => {
        if (!rlSelecting) return;
        const li = e.target.closest('.rl-it');
        const cb = li && li.querySelector('.rl-pick');
        if (!cb) return;
        if (e.target !== cb) {
            e.preventDefault();
            e.stopPropagation();
            cb.checked = !cb.checked;
        }
        updateIssueSelect();
    }, true);
    document.querySelectorAll('[data-bulk-role]').forEach(btn => btn.addEventListener('click', () => {
        const lis = rlPicked();
        if (!lis.length) return;
        const role = btn.dataset.bulkRole || null;
        setEntriesRole(lis, role).then(ok => {
            if (!ok) return;
            clearIssueSelection();
            CLU.toast(`${role ? RL_ROLE_LABELS[role] : 'No role'} set on ${lis.length} issue${lis.length === 1 ? '' : 's'}`, 'success');
        });
    }));

    list.addEventListener('click', e => {
        const mv = e.target.closest('[data-move]');
        if (mv) moveItem(mv.closest('.rl-it'), parseInt(mv.dataset.move, 10));
    });

    // The description: two lines, then More if it runs longer.
    const desc = document.getElementById('rlDesc');
    const more = document.getElementById('rlDescMore');
    if (desc && more) {
        more.hidden = desc.scrollHeight <= desc.clientHeight + 1;
        more.addEventListener('click', () => {
            const open = desc.classList.toggle('open');
            more.textContent = open ? 'Less' : 'More';
            more.setAttribute('aria-expanded', open ? 'true' : 'false');
        });
    }

    if (typeof Sortable !== 'undefined') {
        sortableInstance = Sortable.create(list, {
            disabled: true,
            animation: 150,
            ghostClass: 'sortable-ghost',
            chosenClass: 'sortable-chosen',
            filter: '.dropdown-menu, .btn',
            preventOnFilter: false,
            onEnd: saveOrder
        });
    }
    refreshReadState();
});

// ==========================================
// Comic Reader Bridge
// ==========================================
// The reader itself lives in static/js/reader.js (loaded before this file).
// This page used to carry a near-verbatim fork of it, which meant every reader
// fix had to be made twice and the two drifted apart. Instead we publish the
// contract reader.js documents at the top of that file:
//   window._readerAllItems      -- ordered sibling list for "next issue"
//   window._readerReadIssuesSet -- paths already read
//   window._readerOnMarkedRead  -- optional callback when one is marked read

// Reading list navigation
let readingListEntries = [];      // All matched entries [{path, name, thumbnail, series, issue}, ...]

// Read status tracking
let readIssuesSet = new Set();

/**
 * Open a comic from the reading list.
 * Keeps the reorder-mode guard, then delegates to the shared reader.
 * @param {string} filePath
 */
function openReadingListComic(filePath) {
    if (reorderMode) return;
    if (typeof window.openComicReader !== 'function') {
        CLU.toast('Reader failed to load. Try refreshing the page.', 'error');
        return;
    }
    // Publish siblings in reading-list order so "next issue" follows the list
    // rather than folder order. reader.js finds the current index by path.
    window._readerAllItems = readingListEntries.map(e => ({
        type: 'file',
        name: e.name,
        path: e.path,
        thumbnailUrl: e.thumbnail
    }));
    window.openComicReader(filePath);
}

function updateReadIcon(comicPath, isRead) {
    if (isRead) readIssuesSet.add(comicPath); else readIssuesSet.delete(comicPath);
    refreshReadState();
}

// Set Read Date: the dialog and endpoint Library uses (partials/modal_set_read_date.html,
// POST /api/mark-comic-read). Saving marks the issue read, dated as chosen.
function openSetReadDateModal(comicPath, isRead) {
    document.getElementById('readDateComicPath').value = comicPath;
    document.getElementById('setReadDateModalTitle').textContent = isRead ? 'Update Read Date' : 'Set Read Date';
    document.getElementById('readDateInput').value = new Date().toISOString().split('T')[0];
    new bootstrap.Modal(document.getElementById('setReadDateModal')).show();
}

function submitReadDate() {
    const comicPath = document.getElementById('readDateComicPath').value;
    const dateValue = document.getElementById('readDateInput').value;
    if (!dateValue) {
        CLU.showError('Please select a date');
        return;
    }
    const readAt = `${dateValue}T${new Date().toTimeString().split(' ')[0]}`;
    fetch('/api/mark-comic-read', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ path: comicPath, read_at: readAt })
    })
        .then(r => r.json())
        .then(data => {
            if (!data.success) {
                CLU.showError(data.error || 'Failed to save read date');
                return;
            }
            bootstrap.Modal.getInstance(document.getElementById('setReadDateModal')).hide();
            updateReadIcon(comicPath, true);
            CLU.showSuccess('Read date saved successfully');
        })
        .catch(err => CLU.showError('Error saving read date: ' + err.message));
}

function buildReadingListEntries() {
    readingListEntries = rlItems().filter(li => rlItemPath(li) && rlRoleKeeps(li)).map(li => {
        const cover = li.querySelector('.book-cover[data-file-path]');
        const series = li.dataset.series || '';
        const issue = li.dataset.issue || '';
        return {
            path: cover.dataset.filePath,
            series: series,
            issue: issue,
            thumbnail: cover.style.backgroundImage.replace(/url\(['"]?([^'"]+)['"]?\)/, '$1'),
            name: `${series} #${issue}`
        };
    });
}

function loadReadIssues() {
    fetch('/api/issues-read-paths')
        .then(r => r.json())
        .then(data => {
            readIssuesSet = new Set(data.paths || []);
            // Republish: this rebinds the variable, so any reference handed to
            // reader.js earlier would be stale.
            window._readerReadIssuesSet = readIssuesSet;
            // Back-fill the ticks, the bar and Up next for what is read.
            refreshReadState();
        })
        .catch(err => console.warn('Failed to load read issues:', err));
}

// ==========================================
// Set up event listeners when DOM is ready
// ==========================================
document.addEventListener('DOMContentLoaded', function () {
    if (!document.getElementById('rlItems')) return;
    // Build the reading list entries from DOM
    buildReadingListEntries();

    // Load read issues for status icons
    loadReadIssues();

    // Let the shared reader update this page's read badges when it marks an
    // issue read (part of the reader.js host contract).
    window._readerOnMarkedRead = function (path) {
        updateReadIcon(path, true);
    };

    // All reader controls (close, bookmark, resume, Escape) are
    // wired by reader.js -- do not re-bind them here or handlers fire twice.
});

// ==========================================
// GitHub Tree Browser
// ==========================================

let _githubTreeData = null;
let _collapsedFolders = new Set();
let _githubTreeParsed = null; // { folders, folderMap, subFolderIndex }

// Configured repositories ([{spec, name, branch, url, fetched_at}]), null until
// fetched; the one being browsed; and each repo's tree once loaded, so
// switching back and forth does not refetch.
let _githubRepos = null;
let _githubDefaultRepo = null;
let _githubCurrentRepo = null;
const _githubTrees = {};

function _githubRepoLabel(repo) {
    return repo.branch ? `${repo.name} (${repo.branch})` : repo.name;
}

function _formatAge(seconds) {
    if (!seconds) return '';
    const mins = Math.max(0, Math.round((Date.now() / 1000 - seconds) / 60));
    if (mins < 1) return 'just now';
    if (mins < 60) return `${mins} min ago`;
    const hours = Math.round(mins / 60);
    if (hours < 24) return `${hours} h ago`;
    return `${Math.round(hours / 24)} d ago`;
}

function _renderGithubRepoStatus() {
    const status = document.getElementById('githubRepoStatus');
    if (!status) return;
    const loaded = _githubTrees[_githubCurrentRepo];
    if (!loaded) { status.textContent = ''; return; }
    const count = loaded.tree.filter(i => i.type === 'blob').length;
    let text = `${count} list${count !== 1 ? 's' : ''} · updated ${_formatAge(loaded.fetched_at)}`;
    if (loaded.truncated) text += ' · GitHub truncated this tree, some lists may be missing';
    status.textContent = text;
}

function _renderGithubRepoBar() {
    const select = document.getElementById('githubRepoSelect');
    const link = document.getElementById('githubRepoLink');
    const refresh = document.getElementById('githubRepoRefresh');
    if (!select) return;

    select.replaceChildren(...(_githubRepos || []).map(repo => {
        const opt = document.createElement('option');
        opt.value = repo.spec;
        opt.textContent = _githubRepoLabel(repo);
        return opt;
    }));
    const current = (_githubRepos || []).find(r => r.spec === _githubCurrentRepo);
    select.disabled = !current;
    refresh.disabled = !current;
    if (current) {
        select.value = current.spec;
        link.href = current.url;
        link.classList.remove('disabled');
    } else {
        link.removeAttribute('href');
        link.classList.add('disabled');
    }
    _renderGithubRepoStatus();
    _renderGithubRepoRows();
}

function _renderGithubRepoRows() {
    const rows = document.getElementById('githubRepoRows');
    if (!rows) return;
    rows.replaceChildren();
    (_githubRepos || []).forEach(repo => addGithubRepoRow(repo.spec));
    if (!rows.children.length) addGithubRepoRow('');
}

function addGithubRepoRow(value) {
    const rows = document.getElementById('githubRepoRows');
    if (!rows) return;
    const row = document.createElement('div');
    row.className = 'input-group input-group-sm github-repo-row';

    const input = document.createElement('input');
    input.type = 'text';
    input.className = 'form-control github-repo-input';
    input.placeholder = 'owner/repo';
    input.setAttribute('aria-label', 'Repository');
    input.value = value;

    const remove = document.createElement('button');
    remove.type = 'button';
    remove.className = 'btn btn-outline-danger';
    remove.title = 'Remove';
    remove.setAttribute('aria-label', 'Remove repository');
    remove.innerHTML = '<i class="bi bi-x-lg" aria-hidden="true"></i>';
    remove.onclick = () => row.remove();

    row.append(input, remove);
    rows.appendChild(row);
    if (!value) input.focus();
}

function restoreDefaultGithubRepo() {
    if (!_githubDefaultRepo) return;
    const inputs = Array.from(document.querySelectorAll('#githubRepoRows .github-repo-input'));
    if (inputs.some(i => i.value.trim().toLowerCase() === _githubDefaultRepo.toLowerCase())) return;
    const blank = inputs.find(i => !i.value.trim());
    if (blank) blank.value = _githubDefaultRepo;
    else addGithubRepoRow(_githubDefaultRepo);
}

function saveGithubRepos() {
    const repos = Array.from(document.querySelectorAll('#githubRepoRows .github-repo-input'))
        .map(i => i.value.trim())
        .filter(Boolean);
    const btn = document.getElementById('githubRepoSave');
    btn.disabled = true;

    fetch('/api/reading-lists/github-repos', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ repos })
    })
        .then(r => r.json())
        .then(data => {
            if (!data.success) throw new Error(data.message || 'Failed to save');
            _githubRepos = data.repos;
            const specs = data.repos.map(r => r.spec);
            Object.keys(_githubTrees).forEach(s => { if (!specs.includes(s)) delete _githubTrees[s]; });
            if (!specs.includes(_githubCurrentRepo)) {
                _githubCurrentRepo = specs[0] || null;
                _clearGithubTree();
            }
            _renderGithubRepoBar();
            const panel = document.getElementById('githubRepoManage');
            if (panel && specs.length) bootstrap.Collapse.getOrCreateInstance(panel).hide();
            CLU.toast('Repositories saved', 'success');
            loadGithubTree();
        })
        .catch(err => CLU.toast(err.message, 'error'))
        .finally(() => { btn.disabled = false; });
}

function selectGithubRepo(spec) {
    if (spec === _githubCurrentRepo) return;
    _githubCurrentRepo = spec;
    // Drop the old repo's checkboxes now: getSelectedFiles() reads the whole
    // document, and the new tree may be slow to arrive or fail to.
    _clearGithubTree();
    _renderGithubRepoBar();
    loadGithubTree();
}

// The repo whose tree is in #githubTreeContent (null when it holds none).
// Import sends this, not _githubCurrentRepo, so paths and repo always agree.
let _githubRenderedRepo = null;

function _clearGithubTree() {
    const content = document.getElementById('githubTreeContent');
    if (content) content.replaceChildren();
    _githubRenderedRepo = null;
    _githubTreeData = null;
    _treeAnchor = null;
    updateSelectedCount();
}

function _loadGithubRepos() {
    return fetch('/api/reading-lists/github-repos')
        .then(r => r.json())
        .then(data => {
            if (!data.success) throw new Error(data.message || 'Failed to load repositories');
            _githubRepos = data.repos;
            _githubDefaultRepo = data.default;
            if (!_githubRepos.some(r => r.spec === _githubCurrentRepo)) {
                _githubCurrentRepo = _githubRepos.length ? _githubRepos[0].spec : null;
            }
            _renderGithubRepoBar();
        });
}

function _showGithubTree(spec) {
    const loaded = _githubTrees[spec];
    _githubTreeData = loaded.tree;
    renderTreeView(loaded.tree);
    _githubRenderedRepo = spec;
    updateSelectedCount();
    const filter = document.getElementById('githubTreeFilter');
    if (filter && filter.value) filterTree(filter.value);
    _renderGithubRepoStatus();
}

function loadGithubTree(force = false) {
    const loading = document.getElementById('githubTreeLoading');
    const content = document.getElementById('githubTreeContent');
    const error = document.getElementById('githubTreeError');

    if (!loading) return; // Not on the reading lists page

    if (_githubRepos === null) {
        _loadGithubRepos()
            .then(() => loadGithubTree(force))
            .catch(err => {
                loading.classList.add('d-none');
                error.classList.remove('d-none');
                error.textContent = err.message;
            });
        return;
    }

    const spec = _githubCurrentRepo;
    if (!spec) {
        _clearGithubTree();
        _renderGithubRepoStatus();
        loading.classList.add('d-none');
        error.classList.add('d-none');
        content.classList.remove('d-none');
        content.appendChild(CLU.emptyState({
            icon: 'bi-github', title: 'No repositories',
            message: 'Add one under Repositories to browse its reading lists.', compact: true,
        }));
        const panel = document.getElementById('githubRepoManage');
        if (panel) bootstrap.Collapse.getOrCreateInstance(panel).show();
        return;
    }

    if (!force && _githubTrees[spec]) {
        // Reopening the modal or the tab lands here: re-rendering would throw
        // away every ticked list and opened folder, so only render a switch.
        if (_githubRenderedRepo !== spec) _showGithubTree(spec);
        loading.classList.add('d-none');
        error.classList.add('d-none');
        content.classList.remove('d-none');
        return;
    }

    const refresh = document.getElementById('githubRepoRefresh');
    if (refresh) refresh.disabled = true;
    loading.classList.remove('d-none');
    content.classList.add('d-none');
    error.classList.add('d-none');

    const url = `/api/reading-lists/github-tree?repo=${encodeURIComponent(spec)}` + (force ? '&refresh=1' : '');
    fetch(url)
        .then(r => r.json())
        .then(data => {
            if (!data.success) throw new Error(data.message || 'Failed to load');
            // refresh_error: the fetch failed and the server answered with the
            // tree it still has. Keep the copy already on screen (and its
            // ticks) if there is one; otherwise that older tree is the tree.
            const keep = !!data.refresh_error && !!_githubTrees[spec];
            if (!keep) {
                _githubTrees[spec] = { tree: data.tree, fetched_at: data.fetched_at, truncated: !!data.truncated };
            }
            if (spec !== _githubCurrentRepo) return; // the user switched away meanwhile
            if (!keep || _githubRenderedRepo !== spec) _showGithubTree(spec);
            loading.classList.add('d-none');
            content.classList.remove('d-none');
            if (data.refresh_error) {
                CLU.toast('Showing the saved copy. Refresh failed: ' + data.refresh_error, 'error');
            } else if (force) {
                CLU.toast('Repository refreshed', 'success');
            }
        })
        .catch(err => {
            if (spec !== _githubCurrentRepo) return;
            loading.classList.add('d-none');
            if (_githubTrees[spec]) {
                // A failed refresh keeps the tree we already have (and its ticks).
                if (_githubRenderedRepo !== spec) _showGithubTree(spec);
                content.classList.remove('d-none');
                CLU.toast('Refresh failed: ' + err.message, 'error');
                return;
            }
            _clearGithubTree();
            error.classList.remove('d-none');
            error.textContent = 'Failed to load repository: ' + err.message;
        })
        .finally(() => {
            if (refresh) refresh.disabled = !_githubCurrentRepo;
        });
}

// One indent step per level. reading_lists.css draws each folder's guide line
// from the same numbers (--tree-step, --tree-gutter), so keep them in sync.
const TREE_STEP_PX = 22;
const TREE_GUTTER_PX = 12;

function _treeIndent(depth) {
    return (depth * TREE_STEP_PX + TREE_GUTTER_PX) + 'px';
}

function _createFolderEl(folder) {
    const parsed = _githubTreeParsed;
    const div = document.createElement('div');
    div.className = 'tree-folder';
    div.dataset.path = folder.path;

    const header = document.createElement('div');
    // pe-3, not px-3: Bootstrap's spacing utilities are !important and would
    // override the per-depth padding-left, flattening the tree.
    header.className = 'tree-item tree-folder-header d-flex align-items-center pe-3 py-2';
    header.style.cursor = 'pointer';
    const depth = folder.path.split('/').length - 1;
    header.style.paddingLeft = _treeIndent(depth);
    header.onclick = () => toggleFolder(folder.path);

    header.innerHTML = `
        <i class="bi bi-chevron-down me-2 folder-chevron" style="transition: transform 0.2s; transform: rotate(-90deg);"></i>
        <i class="bi bi-folder-fill text-warning me-2"></i>
        <span>${CLU.escapeHtml(folder.path.split('/').pop())}</span>
    `;
    div.appendChild(header);

    // Child container — starts hidden and unloaded
    const children = document.createElement('div');
    children.className = 'tree-children';
    children.style.setProperty('--tree-depth', depth);
    children.dataset.folderPath = folder.path;
    children.dataset.loaded = 'false';
    children.style.display = 'none';

    div.appendChild(children);

    // Track as collapsed
    _collapsedFolders.add(folder.path);

    return div;
}

function _createFileEl(file, depth) {
    const div = document.createElement('div');
    div.className = 'tree-item tree-file d-flex align-items-center pe-3 py-2';
    div.dataset.path = file.path;
    div.style.paddingLeft = _treeIndent(depth);

    const filename = file.path.split('/').pop().replace(/\.cbl$/i, '');
    div.innerHTML = `
        <div class="form-check mb-0">
            <input class="form-check-input tree-file-check" type="checkbox" value="${CLU.escapeHtml(file.path)}" id="chk-${file.path.replace(/[^a-zA-Z0-9]/g, '_')}">
            <label class="form-check-label" for="chk-${file.path.replace(/[^a-zA-Z0-9]/g, '_')}">
                <i class="bi bi-file-earmark-text me-1 text-primary"></i>${CLU.escapeHtml(filename)}
            </label>
        </div>
    `;
    return div;
}

function _loadFolderChildren(path) {
    const children = document.querySelector(`[data-folder-path="${path}"]`);
    if (!children || children.dataset.loaded !== 'false') return;

    const parsed = _githubTreeParsed;

    // Append sub-folders
    const subFolders = parsed.subFolderIndex[path] || [];
    subFolders.forEach(sf => children.appendChild(_createFolderEl(sf)));

    // Append files
    const depth = path.split('/').length;
    (parsed.folderMap[path] || []).forEach(f => {
        children.appendChild(_createFileEl(f, depth));
    });

    children.dataset.loaded = 'true';

    // A folder opened by hand while a search is active must not show the
    // files the search hides.
    const filter = document.getElementById('githubTreeFilter');
    const q = filter ? filter.value.toLowerCase().trim() : '';
    if (q) {
        children.querySelectorAll(':scope > .tree-file').forEach(item => {
            item.style.display = item.dataset.path.toLowerCase().includes(q) ? '' : 'none';
        });
        children.querySelectorAll(':scope > .tree-folder').forEach(sub => {
            const hasMatch = (_githubTreeData || []).some(i => i.type === 'blob'
                && i.path.startsWith(sub.dataset.path + '/')
                && i.path.toLowerCase().includes(q));
            sub.style.display = hasMatch ? '' : 'none';
        });
    }
}

// Shift-click range selection. The anchor is the last checkbox toggled; a
// shift-click sets every *visible* file between it and the clicked one (open
// folders, current search) to the clicked one's new state. Shift is read on
// mousedown because a click on the label reaches the checkbox as a synthetic
// event, and not every browser carries the modifier over to it. keydown sets
// it too, so a keyboard toggle (Space) after a shift-click elsewhere in the
// tree is not mistaken for a range, while Shift+Space still is one.
let _treeAnchor = null;
let _treeShiftDown = false;

function _bindTreeRangeSelect(container) {
    if (container.dataset.rangeBound) return;
    container.dataset.rangeBound = '1';
    container.addEventListener('mousedown', e => { _treeShiftDown = e.shiftKey; });
    container.addEventListener('keydown', e => { _treeShiftDown = e.shiftKey; });
    container.addEventListener('change', e => {
        const cb = e.target;
        if (!cb.classList || !cb.classList.contains('tree-file-check')) return;
        if (_treeShiftDown && _treeAnchor && _treeAnchor !== cb && container.contains(_treeAnchor)) {
            const visible = Array.from(container.querySelectorAll('.tree-file-check'))
                .filter(c => c.offsetParent !== null);
            const a = visible.indexOf(_treeAnchor);
            const b = visible.indexOf(cb);
            if (a !== -1 && b !== -1) {
                const [lo, hi] = a < b ? [a, b] : [b, a];
                for (let i = lo; i <= hi; i++) visible[i].checked = cb.checked;
            }
        }
        _treeShiftDown = false;
        _treeAnchor = cb;
        updateSelectedCount();
    });
}

function renderTreeView(tree) {
    const container = document.getElementById('githubTreeContent');
    if (!container) return;

    container.innerHTML = '';
    _treeAnchor = null;
    _bindTreeRangeSelect(container);
    _collapsedFolders.clear();

    // Build data structures
    const folders = tree.filter(i => i.type === 'tree');
    const files = tree.filter(i => i.type === 'blob');

    const folderMap = {};
    folders.forEach(f => { folderMap[f.path] = []; });
    folderMap[''] = [];

    files.forEach(f => {
        const parts = f.path.split('/');
        const parent = parts.length > 1 ? parts.slice(0, -1).join('/') : '';
        if (folderMap[parent] === undefined) folderMap[parent] = [];
        folderMap[parent].push(f);
    });

    // Index sub-folders by parent for fast lookup
    const subFolderIndex = {};
    folders.forEach(f => {
        const parts = f.path.split('/');
        const parent = parts.length > 1 ? parts.slice(0, -1).join('/') : '';
        if (!subFolderIndex[parent]) subFolderIndex[parent] = [];
        subFolderIndex[parent].push(f);
    });

    // Store parsed data for lazy loading
    _githubTreeParsed = { folders, folderMap, subFolderIndex };

    // Render only root level
    const rootFolders = subFolderIndex[''] || [];
    const rootFiles = folderMap[''] || [];

    rootFolders.forEach(f => container.appendChild(_createFolderEl(f)));
    rootFiles.forEach(f => container.appendChild(_createFileEl(f, 0)));
}

function toggleFolder(path) {
    const children = document.querySelector(`[data-folder-path="${path}"]`);
    const header = children?.previousElementSibling;
    const chevron = header?.querySelector('.folder-chevron');

    if (!children) return;

    if (_collapsedFolders.has(path)) {
        // Expanding — lazy-load children on first open
        _loadFolderChildren(path);
        _collapsedFolders.delete(path);
        children.style.display = '';
        if (chevron) chevron.style.transform = '';
    } else {
        _collapsedFolders.add(path);
        children.style.display = 'none';
        if (chevron) chevron.style.transform = 'rotate(-90deg)';
    }
}

function _ensureFolderLoaded(path) {
    // Ensure this folder and all its ancestors have their children loaded
    const parts = path.split('/');
    for (let i = 1; i <= parts.length; i++) {
        const ancestorPath = parts.slice(0, i).join('/');
        _loadFolderChildren(ancestorPath);
    }
}

function filterTree(query) {
    const q = query.toLowerCase().trim();

    if (!q) {
        // Reset: show all loaded folders/files, restore collapse state
        document.querySelectorAll('#githubTreeContent .tree-file').forEach(i => i.style.display = '');
        document.querySelectorAll('#githubTreeContent .tree-folder').forEach(f => {
            f.style.display = '';
            // Restore collapsed state for children containers
            const childDiv = f.querySelector(':scope > .tree-children');
            if (childDiv && _collapsedFolders.has(f.dataset.path)) {
                childDiv.style.display = 'none';
            }
        });
        return;
    }

    // Force-load folders that contain matching files
    if (_githubTreeData) {
        _githubTreeData.forEach(item => {
            if (item.type === 'blob' && item.path.toLowerCase().includes(q)) {
                const parts = item.path.split('/');
                if (parts.length > 1) {
                    const parentPath = parts.slice(0, -1).join('/');
                    _ensureFolderLoaded(parentPath);
                }
            }
        });
    }

    const items = document.querySelectorAll('#githubTreeContent .tree-file');
    const folders = document.querySelectorAll('#githubTreeContent .tree-folder');

    // Hide all folders first, show matching files
    folders.forEach(f => f.style.display = 'none');
    items.forEach(item => {
        const path = item.dataset.path.toLowerCase();
        const match = path.includes(q);
        item.style.display = match ? '' : 'none';
        // Show parent folders if match
        if (match) {
            let current = item.parentElement;
            while (current && current.id !== 'githubTreeContent') {
                if (current.classList.contains('tree-folder')) {
                    current.style.display = '';
                    // Also show the children container
                    const childDiv = current.querySelector(':scope > .tree-children');
                    if (childDiv) childDiv.style.display = '';
                }
                current = current.parentElement;
            }
        }
    });
}

function getSelectedFiles() {
    const checks = document.querySelectorAll('.tree-file-check:checked');
    return Array.from(checks).map(c => c.value);
}

function updateSelectedCount() {
    const count = document.querySelectorAll('.tree-file-check:checked').length;
    const el = document.getElementById('selectedCount');
    if (el) el.textContent = `${count} file${count !== 1 ? 's' : ''} selected`;
}

function selectAllVisible() {
    document.querySelectorAll('.tree-file').forEach(item => {
        if (item.style.display !== 'none') {
            const cb = item.querySelector('.tree-file-check');
            if (cb) cb.checked = true;
        }
    });
    updateSelectedCount();
}

function deselectAll() {
    document.querySelectorAll('.tree-file-check').forEach(cb => cb.checked = false);
    updateSelectedCount();
}

function importSelectedFiles() {
    const files = getSelectedFiles();
    if (files.length === 0) {
        CLU.toast('No files selected', 'error');
        return;
    }

    const btn = document.getElementById('importBatchBtn');
    btn.disabled = true;
    btn.querySelector('.btn-text').classList.add('d-none');
    btn.querySelector('.btn-loading').classList.remove('d-none');

    fetch('/api/reading-lists/import-batch', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ repo: _githubRenderedRepo, files: files })
    })
        .then(r => r.json())
        .then(data => {
            if (data.success) {
                // Close modal
                const modal = bootstrap.Modal.getInstance(document.getElementById('importGithubModal'));
                if (modal) modal.hide();

                CLU.toast(`Importing ${data.tasks.length} list(s) -- track progress in the navbar`, 'info', 5000);

                // Poll each task
                data.tasks.forEach(task => {
                    pollImportStatus(task.task_id, task.filename);
                });
            } else {
                CLU.toast('Error: ' + data.message, 'error');
            }
        })
        .catch(err => {
            CLU.toast('Import failed: ' + err.message, 'error');
        })
        .finally(() => {
            btn.disabled = false;
            btn.querySelector('.btn-text').classList.remove('d-none');
            btn.querySelector('.btn-loading').classList.add('d-none');
        });
}

// ==========================================
// Metron Reading List Browser
// ==========================================

// A provider that returned nothing: "no matches" for a query, a plain empty
// state when there was no query. The button empties the search box.
function showProviderEmpty(empty, inputId, noun, query) {
    if (!empty || !window.CLU) return;
    const node = query
        ? CLU.noMatches({
            noun, query, compact: true,
            onClear: () => {
                const input = document.getElementById(inputId);
                if (!input) return;
                input.value = '';
                input.dispatchEvent(new Event('input', { bubbles: true }));
            },
        })
        : CLU.emptyState({ icon: 'bi-inbox', title: 'No ' + noun + ' available', compact: true });
    empty.replaceChildren(node);
}

let _metronListsData = null;

function loadMetronLists() {
    if (_metronListsData) {
        renderMetronLists(_metronListsData);
        return;
    }

    const loading = document.getElementById('metronListLoading');
    const content = document.getElementById('metronListContent');
    const error = document.getElementById('metronListError');
    const empty = document.getElementById('metronListEmpty');
    const notConfigured = document.getElementById('metronNotConfigured');

    if (!loading) return;

    loading.classList.remove('d-none');
    content.classList.add('d-none');
    error.classList.add('d-none');
    empty.classList.add('d-none');
    notConfigured.classList.add('d-none');

    fetch('/api/reading-lists/metron-browse')
        .then(r => r.json())
        .then(data => {
            loading.classList.add('d-none');
            if (data.success) {
                _metronListsData = data.lists;
                if (data.lists.length === 0) {
                    empty.classList.remove('d-none');
                    showProviderEmpty(empty, 'metronSearchInput', 'reading lists', '');
                } else {
                    renderMetronLists(data.lists);
                    content.classList.remove('d-none');
                }
            } else {
                if (data.message && data.message.includes('not configured')) {
                    notConfigured.classList.remove('d-none');
                } else {
                    error.classList.remove('d-none');
                    error.textContent = data.message || 'Failed to load';
                }
            }
        })
        .catch(err => {
            loading.classList.add('d-none');
            error.classList.remove('d-none');
            error.textContent = 'Failed to load reading lists: ' + err.message;
        });
}

function searchMetronLists(query) {
    const loading = document.getElementById('metronListLoading');
    const content = document.getElementById('metronListContent');
    const error = document.getElementById('metronListError');
    const empty = document.getElementById('metronListEmpty');
    const notConfigured = document.getElementById('metronNotConfigured');

    loading.classList.remove('d-none');
    content.classList.add('d-none');
    error.classList.add('d-none');
    empty.classList.add('d-none');
    notConfigured.classList.add('d-none');

    const url = query
        ? `/api/reading-lists/metron-browse?search=${encodeURIComponent(query)}`
        : '/api/reading-lists/metron-browse';

    fetch(url)
        .then(r => r.json())
        .then(data => {
            loading.classList.add('d-none');
            if (data.success) {
                if (!query) _metronListsData = data.lists;
                if (data.lists.length === 0) {
                    empty.classList.remove('d-none');
                    showProviderEmpty(empty, 'metronSearchInput', 'reading lists', query);
                } else {
                    renderMetronLists(data.lists);
                    content.classList.remove('d-none');
                }
            } else {
                if (data.message && data.message.includes('not configured')) {
                    notConfigured.classList.remove('d-none');
                } else {
                    error.classList.remove('d-none');
                    error.textContent = data.message || 'Failed to search';
                }
            }
        })
        .catch(err => {
            loading.classList.add('d-none');
            error.classList.remove('d-none');
            error.textContent = 'Search failed: ' + err.message;
        });
}

function renderMetronLists(lists) {
    const container = document.getElementById('metronListContent');
    if (!container) return;

    container.innerHTML = '';

    lists.forEach(list => {
        const div = document.createElement('div');
        div.className = 'metron-list-item d-flex align-items-center px-3 py-2';
        div.style.borderBottom = '1px solid #dee2e6';

        const name = list.name || 'Unnamed List';
        const user = (list.user && typeof list.user === 'object') ? (list.user.username || '') : (list.user || '');
        const rating = list.average_rating;
        const listId = list.id;

        let ratingHtml = '';
        if (rating !== null && rating !== undefined) {
            const stars = Math.round(rating);
            ratingHtml = `<span class="text-warning ms-2" title="Rating: ${Number(rating) || 0}">`;
            for (let i = 0; i < 5; i++) {
                ratingHtml += i < stars ? '<i class="bi bi-star-fill"></i>' : '<i class="bi bi-star"></i>';
            }
            ratingHtml += '</span>';
        }

        div.innerHTML = `
            <div class="form-check mb-0 flex-grow-1">
                <input class="form-check-input metron-list-check" type="checkbox" value="${parseInt(listId, 10) || 0}" id="metron-chk-${parseInt(listId, 10) || 0}" onchange="updateMetronSelectedCount()">
                <label class="form-check-label w-100" for="metron-chk-${parseInt(listId, 10) || 0}">
                    <strong>${CLU.escapeHtml(name)}</strong>
                    ${user ? `<span class="text-muted ms-2">by ${CLU.escapeHtml(user)}</span>` : ''}
                    ${ratingHtml}
                </label>
            </div>
        `;
        container.appendChild(div);
    });
}

function getSelectedMetronLists() {
    const checks = document.querySelectorAll('.metron-list-check:checked');
    return Array.from(checks).map(c => parseInt(c.value));
}

function updateMetronSelectedCount() {
    const count = document.querySelectorAll('.metron-list-check:checked').length;
    const el = document.getElementById('metronSelectedCount');
    if (el) el.textContent = `${count} list${count !== 1 ? 's' : ''} selected`;
}

function selectAllMetronVisible() {
    document.querySelectorAll('.metron-list-item').forEach(item => {
        if (item.style.display !== 'none') {
            const cb = item.querySelector('.metron-list-check');
            if (cb) cb.checked = true;
        }
    });
    updateMetronSelectedCount();
}

function deselectAllMetron() {
    document.querySelectorAll('.metron-list-check').forEach(cb => cb.checked = false);
    updateMetronSelectedCount();
}

function importSelectedMetronLists() {
    const listIds = getSelectedMetronLists();
    if (listIds.length === 0) {
        CLU.toast('No lists selected', 'error');
        return;
    }

    const btn = document.getElementById('importMetronBtn');
    btn.disabled = true;
    btn.querySelector('.btn-text').classList.add('d-none');
    btn.querySelector('.btn-loading').classList.remove('d-none');

    fetch('/api/reading-lists/metron-import', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ list_ids: listIds })
    })
        .then(r => r.json())
        .then(data => {
            if (data.success) {
                const modal = bootstrap.Modal.getInstance(document.getElementById('importMetronModal'));
                if (modal) modal.hide();

                CLU.toast(`Importing ${data.tasks.length} list(s) -- track progress in the navbar`, 'info', 5000);

                data.tasks.forEach(task => {
                    pollImportStatus(task.task_id, `Metron list ${task.list_id}`);
                });
            } else {
                CLU.toast('Error: ' + data.message, 'error');
            }
        })
        .catch(err => {
            CLU.toast('Import failed: ' + err.message, 'error');
        })
        .finally(() => {
            btn.disabled = false;
            btn.querySelector('.btn-text').classList.remove('d-none');
            btn.querySelector('.btn-loading').classList.add('d-none');
        });
}

// ==========================================
// Metron Story Arc Browser
// ==========================================

let _metronArcsPage = 0;       // current page loaded (0 = none yet)
let _metronArcsHasNext = false;
let _metronArcsSearchQuery = '';
let _metronArcsLoaded = false;  // true after first successful load
let _metronArcsTotalCount = 0;
let _metronArcsDisplayed = 0;
let _metronArcsFetching = false;
let _metronArcsObserver = null;

function activateMetronTab(tab) {
    const rlTab = document.getElementById('metronRLTab');
    const arcTab = document.getElementById('metronArcTab');
    const importMetronBtn = document.getElementById('importMetronBtn');
    const importMetronArcBtn = document.getElementById('importMetronArcBtn');

    if (tab === 'story-arcs' && arcTab) {
        const bsTab = new bootstrap.Tab(arcTab);
        bsTab.show();
        if (importMetronBtn) importMetronBtn.classList.add('d-none');
        if (importMetronArcBtn) importMetronArcBtn.classList.remove('d-none');
    } else if (rlTab) {
        const bsTab = new bootstrap.Tab(rlTab);
        bsTab.show();
        if (importMetronBtn) importMetronBtn.classList.remove('d-none');
        if (importMetronArcBtn) importMetronArcBtn.classList.add('d-none');
    }
}

function loadMetronArcs() {
    if (_metronArcsLoaded && !_metronArcsSearchQuery) {
        return; // already showing browse results
    }
    // Back to the browse list, so the box must not keep the old query. A
    // dispatched input event always runs (CLU.bindSearch), and
    // searchMetronArcs('') loads the browse list.
    const searchInput = document.getElementById('metronArcSearchInput');
    if (searchInput && searchInput.value) {
        searchInput.value = '';
        searchInput.dispatchEvent(new Event('input', { bubbles: true }));
        return;
    }
    _metronArcsSearchQuery = '';
    _metronArcsPage = 0;
    _metronArcsDisplayed = 0;
    fetchMetronArcsPage(1);
}

function searchMetronArcs(query) {
    _metronArcsSearchQuery = query;
    _metronArcsPage = 0;
    _metronArcsDisplayed = 0;
    if (!query) {
        _metronArcsLoaded = false; // allow browse reload
    }
    fetchMetronArcsPage(1);
}

function fetchMetronArcsPage(page) {
    if (_metronArcsFetching) return;
    _metronArcsFetching = true;

    const loading = document.getElementById('metronArcListLoading');
    const content = document.getElementById('metronArcListContent');
    const error = document.getElementById('metronArcListError');
    const empty = document.getElementById('metronArcListEmpty');
    const notConfigured = document.getElementById('metronArcNotConfigured');
    const sentinel = document.getElementById('metronArcScrollSentinel');
    const sentinelSpinner = document.getElementById('metronArcSentinelSpinner');
    const pageInfo = document.getElementById('metronArcPageInfo');

    if (!loading) { _metronArcsFetching = false; return; }

    const append = page > 1;

    if (!append) {
        loading.classList.remove('d-none');
        content.classList.add('d-none');
        error.classList.add('d-none');
        empty.classList.add('d-none');
        notConfigured.classList.add('d-none');
        if (sentinel) sentinel.classList.add('d-none');
        if (pageInfo) pageInfo.classList.add('d-none');
    } else {
        // Show the spinner inside the sentinel while fetching
        if (sentinelSpinner) sentinelSpinner.classList.remove('d-none');
    }

    let url = `/api/reading-lists/metron-browse-arcs?page=${page}`;
    if (_metronArcsSearchQuery) {
        url += `&search=${encodeURIComponent(_metronArcsSearchQuery)}`;
    }

    fetch(url)
        .then(r => r.json())
        .then(data => {
            loading.classList.add('d-none');
            _metronArcsFetching = false;
            if (data.success) {
                _metronArcsPage = data.page;
                _metronArcsHasNext = data.has_next;
                _metronArcsTotalCount = data.count;

                if (data.results.length === 0 && !append) {
                    empty.classList.remove('d-none');
                    showProviderEmpty(empty, 'metronArcSearchInput', 'story arcs', _metronArcsSearchQuery);
                    if (sentinel) sentinel.classList.add('d-none');
                } else {
                    renderMetronArcs(data.results, append);
                    _metronArcsDisplayed += data.results.length;
                    content.classList.remove('d-none');
                    if (!_metronArcsSearchQuery) _metronArcsLoaded = true;

                    // Keep sentinel visible inside scroll container when more pages exist
                    // Hide spinner text until next fetch triggers
                    if (sentinelSpinner) sentinelSpinner.classList.add('d-none');
                    if (_metronArcsHasNext) {
                        if (sentinel) sentinel.classList.remove('d-none');
                        _setupArcScrollObserver();
                    } else {
                        if (sentinel) sentinel.classList.add('d-none');
                        if (_metronArcsObserver) {
                            _metronArcsObserver.disconnect();
                            _metronArcsObserver = null;
                        }
                    }

                    if (pageInfo) {
                        pageInfo.textContent = `Showing ${_metronArcsDisplayed} of ${_metronArcsTotalCount} arcs`;
                        pageInfo.classList.remove('d-none');
                    }
                }
            } else {
                if (data.message && data.message.includes('not configured')) {
                    notConfigured.classList.remove('d-none');
                } else {
                    error.classList.remove('d-none');
                    error.textContent = data.message || 'Failed to load';
                }
                if (sentinel) sentinel.classList.add('d-none');
            }
        })
        .catch(err => {
            loading.classList.add('d-none');
            _metronArcsFetching = false;
            error.classList.remove('d-none');
            error.textContent = 'Failed to load story arcs: ' + err.message;
            if (sentinel) sentinel.classList.add('d-none');
        });
}

function _setupArcScrollObserver() {
    // Clean up previous observer
    if (_metronArcsObserver) {
        _metronArcsObserver.disconnect();
        _metronArcsObserver = null;
    }
    if (!_metronArcsHasNext) return;

    const sentinel = document.getElementById('metronArcScrollSentinel');
    const scrollContainer = document.getElementById('metronArcListContainer');
    if (!sentinel || !scrollContainer) return;

    _metronArcsObserver = new IntersectionObserver((entries) => {
        if (entries[0].isIntersecting && _metronArcsHasNext && !_metronArcsFetching) {
            fetchMetronArcsPage(_metronArcsPage + 1);
        }
    }, {
        root: scrollContainer,
        rootMargin: '200px',
    });
    _metronArcsObserver.observe(sentinel);
}

/**
 * Plain-text snippet of a provider arc description, for the arc pickers.
 * The description is provider HTML: it is parsed in an inert document
 * (DOMParser runs no scripts and loads nothing) and reduced to its text, and
 * the caller escapes the result. It is never inserted as markup.
 */
function arcDescriptionSnippet(desc, maxLen = 80) {
    if (!desc) return '';
    let text = String(desc);
    try {
        text = new DOMParser().parseFromString(text, 'text/html').body.textContent || '';
    } catch (e) {
        text = text.replace(/<[^>]*>?/g, '');
    }
    text = text.replace(/\s+/g, ' ').trim();
    return text.length > maxLen ? text.substring(0, maxLen) + '...' : text;
}

function renderMetronArcs(arcs, append) {
    const container = document.getElementById('metronArcListContent');
    if (!container) return;

    if (!append) container.innerHTML = '';

    arcs.forEach(arc => {
        const div = document.createElement('div');
        div.className = 'metron-arc-item d-flex align-items-center px-3 py-2';
        div.style.borderBottom = '1px solid #dee2e6';

        const name = arc.name || 'Unnamed Arc';
        const desc = arc.desc || arc.description || '';
        const arcId = arc.id;

        let descHtml = '';
        const snippet = arcDescriptionSnippet(desc);
        if (snippet) {
            descHtml = `<span class="text-muted ms-2 small">${CLU.escapeHtml(snippet)}</span>`;
        }

        div.innerHTML = `
            <div class="form-check mb-0 flex-grow-1">
                <input class="form-check-input metron-arc-check" type="checkbox" value="${parseInt(arcId, 10) || 0}" id="metron-arc-chk-${parseInt(arcId, 10) || 0}" onchange="updateMetronArcSelectedCount()">
                <label class="form-check-label w-100" for="metron-arc-chk-${parseInt(arcId, 10) || 0}">
                    <strong>${CLU.escapeHtml(name)}</strong>
                    ${descHtml}
                </label>
            </div>
        `;
        container.appendChild(div);
    });
}

function getSelectedMetronArcs() {
    const checks = document.querySelectorAll('.metron-arc-check:checked');
    return Array.from(checks).map(c => parseInt(c.value));
}

function updateMetronArcSelectedCount() {
    const count = document.querySelectorAll('.metron-arc-check:checked').length;
    const el = document.getElementById('metronArcSelectedCount');
    if (el) el.textContent = `${count} arc${count !== 1 ? 's' : ''} selected`;
}

function selectAllMetronArcsVisible() {
    document.querySelectorAll('.metron-arc-item').forEach(item => {
        if (item.style.display !== 'none') {
            const cb = item.querySelector('.metron-arc-check');
            if (cb) cb.checked = true;
        }
    });
    updateMetronArcSelectedCount();
}

function deselectAllMetronArcs() {
    document.querySelectorAll('.metron-arc-check').forEach(cb => cb.checked = false);
    updateMetronArcSelectedCount();
}

function importSelectedMetronArcs() {
    const arcIds = getSelectedMetronArcs();
    if (arcIds.length === 0) {
        CLU.toast('No arcs selected', 'error');
        return;
    }

    const btn = document.getElementById('importMetronArcBtn');
    btn.disabled = true;
    btn.querySelector('.btn-text').classList.add('d-none');
    btn.querySelector('.btn-loading').classList.remove('d-none');

    fetch('/api/reading-lists/metron-import-arcs', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ arc_ids: arcIds })
    })
        .then(r => r.json())
        .then(data => {
            if (data.success) {
                const modal = bootstrap.Modal.getInstance(document.getElementById('importMetronModal'));
                if (modal) modal.hide();

                CLU.toast(`Importing ${data.tasks.length} arc(s) -- track progress in the navbar`, 'info', 5000);

                data.tasks.forEach(task => {
                    pollImportStatus(task.task_id, `Metron arc ${task.arc_id}`);
                });
            } else {
                CLU.toast('Error: ' + data.message, 'error');
            }
        })
        .catch(err => {
            CLU.toast('Import failed: ' + err.message, 'error');
        })
        .finally(() => {
            btn.disabled = false;
            btn.querySelector('.btn-text').classList.remove('d-none');
            btn.querySelector('.btn-loading').classList.add('d-none');
        });
}

// ==========================================
// ComicVine Story Arc Browser
// ==========================================

let _cvArcsLoaded = false;
let _cvArcsSearchQuery = '';

function loadCVArcs() {
    if (_cvArcsLoaded && !_cvArcsSearchQuery) {
        return;
    }
    const searchInput = document.getElementById('cvArcSearchInput');
    if (searchInput && searchInput.value) {
        // Cleared through its input event: a dispatched one always runs
        // (CLU.bindSearch), so searchCVArcs('') reloads the browse list.
        searchInput.value = '';
        searchInput.dispatchEvent(new Event('input', { bubbles: true }));
        return;
    }
    _cvArcsSearchQuery = '';
    fetchCVArcs();
}

function searchCVArcs(query) {
    _cvArcsSearchQuery = query;
    if (!query) {
        _cvArcsLoaded = false;
    }
    fetchCVArcs();
}

function fetchCVArcs() {
    const loading = document.getElementById('cvArcListLoading');
    const content = document.getElementById('cvArcListContent');
    const error = document.getElementById('cvArcListError');
    const empty = document.getElementById('cvArcListEmpty');
    const notConfigured = document.getElementById('cvArcNotConfigured');

    if (!loading) return;

    loading.classList.remove('d-none');
    content.classList.add('d-none');
    error.classList.add('d-none');
    empty.classList.add('d-none');
    notConfigured.classList.add('d-none');

    let url = '/api/reading-lists/cv-browse-arcs';
    if (_cvArcsSearchQuery) {
        url += `?search=${encodeURIComponent(_cvArcsSearchQuery)}`;
    }

    fetch(url)
        .then(r => r.json())
        .then(data => {
            loading.classList.add('d-none');
            if (data.success) {
                if (!data.arcs || data.arcs.length === 0) {
                    empty.classList.remove('d-none');
                    showProviderEmpty(empty, 'cvArcSearchInput', 'story arcs', _cvArcsSearchQuery);
                } else {
                    renderCVArcs(data.arcs);
                    content.classList.remove('d-none');
                    if (!_cvArcsSearchQuery) _cvArcsLoaded = true;
                }
            } else {
                if (data.message && data.message.includes('not configured')) {
                    notConfigured.classList.remove('d-none');
                } else {
                    error.classList.remove('d-none');
                    error.textContent = data.message || 'Failed to load';
                }
            }
        })
        .catch(err => {
            loading.classList.add('d-none');
            error.classList.remove('d-none');
            error.textContent = 'Failed to load story arcs: ' + err.message;
        });
}

function renderCVArcs(arcs) {
    const container = document.getElementById('cvArcListContent');
    if (!container) return;

    container.innerHTML = '';

    arcs.forEach(arc => {
        const div = document.createElement('div');
        div.className = 'cv-arc-item d-flex align-items-center px-3 py-2';
        div.style.borderBottom = '1px solid #dee2e6';

        const name = arc.name || 'Unnamed Arc';
        const desc = arc.description || '';
        const arcId = arc.id;
        const issueCount = arc.issue_count;

        let metaHtml = '';
        if (issueCount) {
            metaHtml += `<span class="badge bg-secondary ms-2">${parseInt(issueCount, 10) || 0} issues</span>`;
        }

        let descHtml = '';
        const snippet = arcDescriptionSnippet(desc);
        if (snippet) {
            descHtml = `<span class="text-muted ms-2 small">${CLU.escapeHtml(snippet)}</span>`;
        }

        div.innerHTML = `
            <div class="form-check mb-0 flex-grow-1">
                <input class="form-check-input cv-arc-check" type="checkbox" value="${parseInt(arcId, 10) || 0}" id="cv-arc-chk-${parseInt(arcId, 10) || 0}" onchange="updateCVArcSelectedCount()">
                <label class="form-check-label w-100" for="cv-arc-chk-${parseInt(arcId, 10) || 0}">
                    <strong>${CLU.escapeHtml(name)}</strong>
                    ${metaHtml}
                    ${descHtml}
                </label>
            </div>
        `;
        container.appendChild(div);
    });
}

function getSelectedCVArcs() {
    const checks = document.querySelectorAll('.cv-arc-check:checked');
    return Array.from(checks).map(c => parseInt(c.value));
}

function updateCVArcSelectedCount() {
    const count = document.querySelectorAll('.cv-arc-check:checked').length;
    const el = document.getElementById('cvArcSelectedCount');
    if (el) el.textContent = `${count} arc${count !== 1 ? 's' : ''} selected`;
}

function selectAllCVArcsVisible() {
    document.querySelectorAll('.cv-arc-item').forEach(item => {
        if (item.style.display !== 'none') {
            const cb = item.querySelector('.cv-arc-check');
            if (cb) cb.checked = true;
        }
    });
    updateCVArcSelectedCount();
}

function deselectAllCVArcs() {
    document.querySelectorAll('.cv-arc-check').forEach(cb => cb.checked = false);
    updateCVArcSelectedCount();
}

function importSelectedCVArcs() {
    const arcIds = getSelectedCVArcs();
    if (arcIds.length === 0) {
        CLU.toast('No arcs selected', 'error');
        return;
    }

    const btn = document.getElementById('importCVArcBtn');
    btn.disabled = true;
    btn.querySelector('.btn-text').classList.add('d-none');
    btn.querySelector('.btn-loading').classList.remove('d-none');

    fetch('/api/reading-lists/cv-import-arcs', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ arc_ids: arcIds })
    })
        .then(r => r.json())
        .then(data => {
            if (data.success) {
                const modal = bootstrap.Modal.getInstance(document.getElementById('importCVModal'));
                if (modal) modal.hide();

                CLU.toast(`Importing ${data.tasks.length} arc(s) -- track progress in the navbar`, 'info', 5000);

                data.tasks.forEach(task => {
                    pollImportStatus(task.task_id, `CV arc ${task.arc_id}`);
                });
            } else {
                CLU.toast('Error: ' + data.message, 'error');
            }
        })
        .catch(err => {
            CLU.toast('Import failed: ' + err.message, 'error');
        })
        .finally(() => {
            btn.disabled = false;
            btn.querySelector('.btn-text').classList.remove('d-none');
            btn.querySelector('.btn-loading').classList.add('d-none');
        });
}

// ==========================================
// Sync Reading List
// ==========================================

// Re-run matching for every entry in this list. Unlike Sync (GitHub sources
// only) this is available for any list, and is the only way an already-imported
// Metron list picks up a matcher fix.
function rematchReadingList(listId) {
    confirmAction(
        'Re-run file matching for every issue in this list? Issues you mapped by hand are kept as they are, and an issue whose match no longer looks right will go back to unmatched.',
        () => doRematchReadingList(listId),
        { title: 'Re-match Issues', confirmText: 'Re-match', variant: 'info' }
    );
}

function doRematchReadingList(listId) {
    const btn = document.getElementById('rematchBtn');
    const originalHtml = btn ? btn.innerHTML : null;
    if (btn) {
        btn.disabled = true;
        btn.innerHTML = '<span class="spinner-border spinner-border-sm me-1"></span>Re-matching...';
    }

    const restore = () => {
        if (btn) {
            btn.disabled = false;
            btn.innerHTML = originalHtml;
        }
    };

    fetch(`/api/reading-lists/${listId}/rematch`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' }
    })
        .then(r => r.json())
        .then(data => {
            if (!data.success) {
                CLU.toast(data.message || 'Re-match failed', 'error');
                restore();
                return;
            }
            pollRematchStatus(data.task_id, restore);
        })
        .catch(err => {
            CLU.toast('Re-match error: ' + err.message, 'error');
            restore();
        });
}

function pollRematchStatus(taskId, onDone) {
    const pollInterval = 1500;

    function check() {
        fetch(`/api/reading-lists/import-status/${taskId}`)
            .then(r => r.json())
            .then(data => {
                if (!data.success) {
                    CLU.toast('Re-match task not found', 'error');
                    onDone();
                    return;
                }
                if (data.status === 'complete') {
                    CLU.toast(`Re-match complete — ${data.message}`, 'success', 8000);
                    setTimeout(() => window.location.reload(), 1500);
                } else if (data.status === 'error') {
                    CLU.toast(`Re-match failed: ${data.message}`, 'error', 10000);
                    onDone();
                } else {
                    setTimeout(check, pollInterval);
                }
            })
            .catch(() => setTimeout(check, pollInterval * 2));
    }

    check();
}

// Ask the source whether this list has moved, and pull it if it has.
//
// The server answers "no changes" straight away -- that check is one request --
// but a real change is applied on a background task, because rebuilding a
// ComicVine arc costs one request per issue. So there are two shapes to handle.
// Opt a reading list into the Wanted page and the nightly source sweep.
// Server-rendered initial state, so there is no seeding fetch on load.
function toggleTrackWanted(listId, input) {
    const enable = input.checked;
    input.disabled = true;

    fetch(`/api/reading-lists/${listId}/track-wanted`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ enabled: enable })
    })
        .then(r => r.json())
        .then(data => {
            input.disabled = false;
            if (!data.success) {
                input.checked = !enable;
                CLU.toast(data.message || 'Could not update this list', 'error');
                return;
            }
            input.checked = !!data.enabled;
            const page = document.getElementById('rlPage');
            if (page) page.dataset.tracking = data.enabled ? '1' : '0';
            const note = document.getElementById('rlTrackNote');
            if (note) {
                if (data.enabled) {
                    note.textContent = 'On your ';
                    const link = document.createElement('a');
                    link.href = input.dataset.wantedUrl;
                    link.textContent = 'Wanted list';
                    note.append(link, ' and searched for every night.');
                } else {
                    note.textContent = 'Track Wanted lists them on Wanted and searches for them every night.';
                }
            }
            CLU.toast(data.message, 'success');
        })
        .catch(err => {
            input.disabled = false;
            input.checked = !enable;
            CLU.toast('Error: ' + err.message, 'error');
        });
}

// Exclude this list from the scheduled reading-list sync, so hand edits are
// not overwritten. The manual Sync item still works on an excluded list.
function toggleExcludeAutoSync(listId, btn) {
    const exclude = btn.dataset.excluded !== '1';
    const box = btn.querySelector('input[type="checkbox"]');
    btn.disabled = true;

    fetch(`/api/reading-lists/${listId}/auto-sync`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ excluded: exclude })
    })
        .then(r => r.json())
        .then(data => {
            btn.disabled = false;
            if (!data.success) {
                CLU.toast(data.message || 'Could not update this list', 'error');
                return;
            }
            btn.dataset.excluded = data.excluded ? '1' : '0';
            if (box) box.checked = !!data.excluded;
            CLU.toast(data.message, 'success');
        })
        .catch(err => {
            btn.disabled = false;
            CLU.toast('Error: ' + err.message, 'error');
        });
}

function syncReadingList(listId) {
    const btn = event.currentTarget;
    const originalHtml = btn.innerHTML;
    btn.disabled = true;
    btn.innerHTML = '<span class="spinner-border spinner-border-sm me-1"></span>Checking...';

    const restore = () => {
        btn.disabled = false;
        btn.innerHTML = originalHtml;
    };

    fetch(`/api/reading-lists/${listId}/sync`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' }
    })
        .then(r => r.json())
        .then(data => {
            if (!data.success) {
                CLU.toast('Sync failed: ' + data.message, 'error');
                restore();
                return;
            }
            if (!data.changed) {
                CLU.toast('No changes detected', 'info');
                restore();
                return;
            }
            btn.innerHTML = '<span class="spinner-border spinner-border-sm me-1"></span>Syncing...';
            pollSyncStatus(data.task_id, restore);
        })
        .catch(err => {
            CLU.toast('Sync error: ' + err.message, 'error');
            restore();
        });
}

function pollSyncStatus(taskId, onDone) {
    const pollInterval = 1500;

    function check() {
        fetch(`/api/reading-lists/import-status/${taskId}`)
            .then(r => r.json())
            .then(data => {
                if (!data.success) {
                    CLU.toast('Sync task not found', 'error');
                    onDone();
                    return;
                }
                if (data.status === 'complete') {
                    CLU.toast(data.message || 'Sync complete', 'success', 8000);
                    setTimeout(() => window.location.reload(), 1500);
                } else if (data.status === 'error') {
                    CLU.toast(`Sync failed: ${data.message}`, 'error', 10000);
                    onDone();
                } else {
                    setTimeout(check, pollInterval);
                }
            })
            .catch(() => setTimeout(check, pollInterval * 2));
    }

    check();
}

// ==========================================
// Source Search (GetComics / Usenet / DC++)
// ==========================================
//
// The fan-out to all three sources lives in clu-source-search.js, shared with
// the Series and Wanted pages. This page used to carry its own GetComics-only
// copy of the modal.

let currentSearchSeries = '';
let currentSearchIssue = '';
let currentSearchYear = '';
let getcomicsModal = null;
let sourceSearch = null;

// The modal only exists for users who can manage the list, so nothing here may
// be built on page load — CLU.createSourceSearch binds a listener to the
// results element as soon as it is created.
function ensureGetComicsModal() {
    if (!getcomicsModal) {
        const el = document.getElementById('getcomicsModal');
        if (!el) return null;
        getcomicsModal = new bootstrap.Modal(el);
    }
    return getcomicsModal;
}

function ensureSourceSearch() {
    if (!sourceSearch) {
        const resultsEl = document.getElementById('getcomicsResults');
        if (!resultsEl) return null;
        sourceSearch = CLU.createSourceSearch({
            resultsEl: resultsEl,
            getContext: () => ({
                series: currentSearchSeries,
                issue: currentSearchIssue,
                year: currentSearchYear,
            }),
            // The shared module speaks Bootstrap severities; CLU.toast() here
            // only knows 'success'/'error' and renders anything else blue.
            toast: (message, type) => CLU.toast(message, type === 'danger' ? 'error' : type),
            // The keep-open button leaves the results up so the user can grab
            // more than one file from a single search.
            onQueued: ({ keepOpen }) => {
                if (!keepOpen) setTimeout(() => getcomicsModal.hide(), 500);
            },
        });
    }
    return sourceSearch;
}

function openGetComicsSearch(series, issueNumber, issueYear) {
    const modal = ensureGetComicsModal();
    if (!modal) return;

    currentSearchSeries = series;
    currentSearchIssue = issueNumber || '';
    currentSearchYear = issueYear || '';

    // The issue's year narrows every source — "Iron Man 8" matches every volume
    // that ever had an #8, "Iron Man 8 2026" matches this one.
    document.getElementById('getcomicsQuery').value =
        [series, currentSearchIssue, currentSearchYear]
            .filter(part => part !== '' && part !== null && part !== undefined)
            .join(' ');

    modal.show();
    doGetComicsSearch();
}

// The query box is the source of truth for the year: seeded by
// openGetComicsSearch(), but a user who edits or clears it widens/narrows
// every source together.
function extractQueryYear(query) {
    const m = String(query).trim().match(/(?:^|\s)((?:19|20)\d{2})$/);
    return m ? m[1] : '';
}

async function doGetComicsSearch() {
    const query = document.getElementById('getcomicsQuery').value.trim();
    if (!query) return;

    const search = ensureSourceSearch();
    if (!search) return;

    // Keep the per-source year filter in step with what's in the box.
    currentSearchYear = extractQueryYear(query);
    await search.run(query);
}

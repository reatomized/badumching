import type { View } from '#shared/router'

import { peek } from '@reatom/core'

import { m } from '#paraglide/messages.js'
import { goView, viewAtom } from '#shared/router'
import { listen } from '#shared/ui'
import { TOOL_SPECS } from '#widgets/assistant'

/** Example prompts, grouped the way the tools are; a tool nobody wrote an example for still gets listed. */
interface Group {
	title: string
	tools: string[]
	prompts: string[]
}

const GROUPS: Group[] = [
	{
		title: m.guide_the_week(),
		tools: ['get_items', 'add_items', 'complete_item', 'edit_item', 'move_item', 'delete_item'],
		prompts: [
			m.guide_whats_on_my_week(),
			m.guide_add_call_the_dentist_to(),
			m.guide_move_the_rfc_draft_to(),
			m.guide_check_off_the_stand_up(),
			m.guide_whats_still_open_on_friday(),
			m.guide_drop_a_calendar_into_the(),
			m.guide_put_book_the_hotel_on(),
		],
	},
	{
		title: m.guide_goals(),
		tools: ['get_goals', 'set_goal'],
		prompts: [
			m.guide_how_is_the_week_going(),
			m.guide_add_write_the_conflict_tests(),
			m.guide_put_outline_the_post_on(),
			m.guide_take_the_dentist_off_its(),
			m.guide_which_goals_have_nothing_this(),
		],
	},
	{
		title: m.guide_boards(),
		tools: ['set_card_field', 'add_column'],
		prompts: [
			m.guide_add_a_card_hire_a(),
			m.guide_set_the_estimate_on_build(),
			m.guide_add_a_column_called_blocked(),
		],
	},
	{
		title: m.guide_journals(),
		tools: ['add_journal_entry'],
		prompts: [m.guide_start_todays_gratitude_entry(), m.guide_add_the_rain_finally_stopped()],
	},
	{
		title: m.guide_social(),
		tools: ['add_post', 'edit_post', 'confirm_posts', 'set_target'],
		prompts: [
			m.guide_whats_on_the_social_calendar(),
			m.guide_add_an_idea_a_thread(),
			m.guide_pencil_the_webmcp_draft_onto(),
			m.guide_schedule_the_newsletter_for_friday(),
			m.guide_everything_went_out_this_week(),
			m.guide_that_tuesday_draft_did_go(),
			m.guide_move_wednesdays_post_to_the(),
			m.guide_aim_for_three_x_posts(),
		],
	},
	{
		title: m.guide_timelines(),
		tools: ['add_task', 'edit_task', 'delete_task'],
		prompts: [m.guide_add_design_review_to_the(), m.guide_push_the_launch_task_out()],
	},
	{
		title: m.guide_pages(),
		tools: ['create_page', 'delete_page', 'open_view'],
		prompts: [m.guide_make_a_page_called_reading(), m.guide_open_the_icebox()],
	},
	{
		title: m.guide_the_monday_review(),
		tools: ['get_review', 'finish_review', 'start_next_week'],
		prompts: [
			m.guide_how_did_last_week_go(),
			m.guide_finish_the_review(),
			m.guide_start_next_week_early(),
		],
	},
	{
		title: m.guide_settings(),
		tools: ['get_settings', 'set_appearance', 'set_preferences', 'open_settings'],
		prompts: [
			m.guide_what_are_my_settings(),
			m.guide_switch_to_dark_mode(),
			m.guide_make_the_accent_amber(),
			m.guide_hide_meeting_times(),
			m.guide_show_goals_as_dots(),
			m.guide_open_calendar_sync(),
		],
	},
]

/** Prompts that do more than one thing: a plan, not an edit. Each gets a line on what happens. */
interface Special extends Group {
	blurb: string
}

const SPECIAL: Special[] = [
	{
		title: m.guide_starving_goals(),
		blurb: m.guide_adds_up_the_estimates_behind(),
		tools: ['goal_balance', 'get_review'],
		prompts: [
			m.guide_which_goals_got_nothing_this(),
			m.guide_where_did_my_finished_time(),
			m.guide_how_did_last_week_split(),
		],
	},
	{
		title: m.guide_plan_a_goal(),
		blurb: m.guide_reads_one_goal_in_full(),
		tools: ['goal_context', 'plan_goal'],
		prompts: [
			m.guide_what_should_i_do_for(),
			m.guide_suggest_three_next_steps_for(),
			m.guide_whats_next_for_the_writing(),
		],
	},
	{
		title: m.guide_stale_item_triage(),
		blurb: m.guide_lists_the_open_to_dos(),
		tools: ['get_stale', 'move_item', 'complete_item', 'delete_item'],
		prompts: [
			m.guide_walk_me_through_the_stuff(),
			m.guide_what_have_i_carried_for(),
			m.guide_lets_clear_the_things_i(),
		],
	},
	{
		title: m.guide_brain_dump(),
		blurb: m.guide_say_a_whole_list_in(),
		tools: ['add_items'],
		prompts: [
			m.guide_sort_this_into_my_week(),
			m.guide_put_these_in_the_icebox(),
			m.guide_add_three_things_to_friday(),
			m.guide_brain_dump_put_them_anywhere(),
		],
	},
	{
		title: m.guide_routines(),
		blurb: m.guide_a_to_do_that_comes(),
		tools: ['add_routine', 'edit_routine', 'remove_routine', 'get_routines'],
		prompts: [
			m.guide_every_weekday_twenty_minutes_of(),
			m.guide_make_the_stand_up_notes(),
			m.guide_make_the_gym_repeat_on(),
			m.guide_the_inbox_routine_is_thirty(),
			m.guide_stop_the_inbox_routine(),
		],
	},
	{
		title: m.guide_meeting_prep(),
		blurb: m.guide_gives_each_imported_meeting_a(),
		tools: ['prep_meetings'],
		prompts: [
			m.guide_make_sure_i_have_time(),
			m.guide_add_half_an_hour_of(),
			m.guide_prep_for_thursdays_meetings(),
		],
	},
	{
		title: m.guide_look_back(),
		blurb: m.guide_searches_this_week_every_archived(),
		tools: ['search'],
		prompts: [
			m.guide_when_did_i_last_touch(),
			m.guide_what_did_i_finish_for(),
			m.guide_find_everything_about_the_offsite(),
		],
	},
	{
		title: m.guide_wrap_up_the_day(),
		blurb: m.guide_one_call_closes_the_day(),
		tools: ['close_day'],
		prompts: [
			m.guide_wrap_up_my_day_i(),
			m.guide_close_out_friday_and_move(),
			m.guide_end_the_day_and_open(),
		],
	},
	{
		title: m.guide_weekend_head_start(),
		blurb: m.guide_on_a_saturday_or_sunday(),
		tools: ['start_next_week', 'get_review', 'finish_review'],
		prompts: [
			m.guide_its_sunday_start_next_week(),
			m.guide_close_out_the_week_now(),
			m.guide_start_next_week_early_then(),
		],
	},
	{
		title: m.guide_put_that_back(),
		blurb: m.guide_undoes_the_last_change_the(),
		tools: ['undo_last', 'redo_last'],
		prompts: [
			m.guide_no_put_that_back(),
			m.guide_undo_what_you_just_did(),
			m.guide_actually_do_it_again(),
		],
	},
	{
		title: m.guide_workback(),
		blurb: m.guide_plans_a_board_backwards_from(),
		tools: ['create_workback'],
		prompts: [
			m.guide_work_back_from_october_15(),
			m.guide_the_launch_moved_to_november(),
			m.guide_plan_the_hiring_board_back(),
		],
	},
	{
		title: m.guide_plan_forward(),
		blurb: m.guide_plans_a_board_forwards_from(),
		tools: ['plan_forward'],
		prompts: [
			m.guide_plan_the_board_forward_from(),
			m.guide_start_the_launch_board_today(),
			m.guide_plan_the_hiring_board_from(),
		],
	},
	{
		title: m.guide_kickoff(),
		blurb: m.guide_sets_up_a_launch_a(),
		tools: ['kickoff'],
		prompts: [
			m.guide_set_up_a_launch_for(),
			m.guide_kick_off_the_q4_release(),
			m.guide_set_up_docs_revamp_for(),
		],
	},
	{
		title: m.guide_mine_the_week(),
		blurb: m.guide_reads_what_the_planner_already(),
		tools: ['mine_ideas', 'add_post'],
		prompts: [
			m.guide_what_could_i_post_about(),
			m.guide_mine_the_last_six_weeks(),
			m.guide_file_the_first_three_the(),
		],
	},
	{
		title: m.guide_plan_a_campaign(),
		blurb: m.guide_lays_the_posts_around_a(),
		tools: ['plan_campaign', 'edit_item', 'edit_post'],
		prompts: [
			m.guide_plan_posts_around_the_webmcp(),
			m.guide_campaign_for_the_launch_on(),
			m.guide_write_the_announcement_for_the(),
		],
	},
]

const SPEC = new Map(TOOL_SPECS.map((t) => [t.name, t]))

function Tools({ names }: { names: string[] }) {
	const present = names.filter((n) => SPEC.has(n))
	if (!present.length) return null
	return (
		<p class="guide-tools">
			{present.map((n, i) => (
				<span>
					{i > 0 ? ', ' : null}
					<code title={SPEC.get(n)!.description}>{n}</code>
				</span>
			))}
		</p>
	)
}

function Prompts({ prompts }: { prompts: string[] }) {
	return (
		<ul class="guide-prompts">
			{prompts.map((p) => (
				<li>“{p}”</li>
			))}
		</ul>
	)
}

const typing = (el: EventTarget | null) =>
	el instanceof HTMLElement &&
	(el.isContentEditable || el.tagName === 'INPUT' || el.tagName === 'TEXTAREA')

/** A page of its own, reached from Settings: how goals work, and what an agent can be asked for. */
export function GuideView() {
	const view = peek(viewAtom)
	const from: View = (view.name === 'guide' && view.from) || { name: 'week' }
	const dismiss = () => goView(from)
	// Escape closes the guide, unless something in front of it (a dialog, the settings drawer) wants the key.
	const onEscape = () =>
		listen(document, 'keydown', (e) => {
			if (e.key !== 'Escape' || typing(e.target)) return
			if (document.querySelector('.modal-overlay, .settings-drawer, .palette')) return
			dismiss()
		})
	const known = new Set([...GROUPS, ...SPECIAL].flatMap((g) => g.tools))
	const others = TOOL_SPECS.filter((t) => !known.has(t.name))

	return (
		<div class="view list-view guide" ref={onEscape}>
			<header class="view-head">
				<div class="view-heading">
					<span class="eyebrow">{m.guide_guide()}</span>
					<h1 class="view-title">{m.guide_how_this_works()}</h1>
					<p class="guide-sub">{m.guide_goals_and_what_you_can()}</p>
				</div>
				<div class="view-tools">
					<button
						class="more-btn guide-close"
						aria-label={m.guide_close_the_guide()}
						title={m.guide_close_esc()}
						on:click={dismiss}
					>
						<svg:svg
							viewBox="0 0 16 16"
							width="16"
							height="16"
							fill="none"
							stroke="currentColor"
							stroke-width="1.6"
							stroke-linecap="round"
							aria-hidden="true"
						>
							<svg:path d="M3.5 3.5l9 9M12.5 3.5l-9 9" />
						</svg:svg>
					</button>
				</div>
			</header>

			<nav class="guide-nav" aria-label={m.guide_sections()}>
				<a href="#guide-goals">{m.guide_how_goals_work()}</a>
				<a href="#guide-prompts">{m.guide_prompts_available()}</a>
				<a href="#guide-special">{m.guide_special_prompts()}</a>
			</nav>

			<section id="guide-goals" class="day-card big-list guide-section">
				<h2 class="guide-h">{m.guide_how_goals_work()}</h2>
				<p>{m.guide_goals_are_optional_most_items()}</p>
				<ul class="guide-list">
					<li>
						<b>{m.guide_pick_a_goals_page()}</b> {m.guide_open_any_page_and_press()}{' '}
						<b>{m.guide_use_for_goals()}</b> {m.guide_in_its_header_its_goal()}{' '}
						<b>{m.guide_stop_using_for_goals()}</b> {m.guide_turns_a_page_with_no()}
					</li>
					<li>
						<b>{m.guide_make_a_goal()}</b> {m.guide_type()} <kbd>{m.guide_goal()}</kbd>{' '}
						{m.guide_on_that_page_or_pick()}
					</li>
					<li>
						<b>{m.guide_a_goals_own_list()}</b> {m.guide_add_under_this_goal_keeps()}
					</li>
					<li>
						<b>{m.guide_link_anything()}</b> {m.guide_type()} <kbd>#</kbd>{' '}
						{m.guide_in_any_item_and_start()}
					</li>
					<li>
						<b>{m.guide_labels()}</b> {m.guide_settings_goal_labels_tag_plain()}
					</li>
					<li>
						<b>{m.guide_what_counts()}</b> {m.guide_readouts_count_items_on_monday()}
					</li>
				</ul>
			</section>

			<section id="guide-prompts" class="day-card big-list guide-section">
				<h2 class="guide-h">{m.guide_prompts_available()}</h2>
				<p>{m.guide_these_work_through_an_agent()}</p>
				<div class="guide-groups">
					{GROUPS.map((g) => (
						<div class="guide-group">
							<h3>{g.title}</h3>
							<Prompts prompts={g.prompts} />
							<Tools names={g.tools} />
						</div>
					))}
					{others.length > 0 ? (
						<div class="guide-group">
							<h3>{m.guide_also()}</h3>
							<ul class="guide-prompts plain">
								{others.map((t) => (
									<li>{t.description}</li>
								))}
							</ul>
							<Tools names={others.map((t) => t.name)} />
						</div>
					) : null}
				</div>
			</section>

			<section id="guide-special" class="day-card big-list guide-section">
				<h2 class="guide-h">{m.guide_special_prompts()}</h2>
				<p>{m.guide_asks_that_make_a_plan()}</p>
				<div class="guide-specials">
					{SPECIAL.map((s) => (
						<div class="guide-group guide-special">
							<h3>{s.title}</h3>
							<p class="guide-blurb">{s.blurb}</p>
							<Prompts prompts={s.prompts} />
							<Tools names={s.tools} />
						</div>
					))}
				</div>
			</section>
		</div>
	)
}

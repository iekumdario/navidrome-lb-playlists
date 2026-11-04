Project: Navidrome plugin that generates playlists for my navidrome users. 

The plugin should periodically retrieve these users playlists from listenbrainz:
- weekly jams - updated weekly
- daily jams - updated daily
- weekly exploration - updated weekly

And also generate these playlists:
- top 100 most listened songs all time - updated monthly
- each years wrapped (most listened songs per year) - updated yearly
- on repeat (most listened songs last month/30 days) - updated monthly

For these last 3 playlists, it should allow the user to choose whether to use navidrome usage data or listenbrainz stats data when generating the playlists.
- if they choose navidrome see if we can create smart playlists instead, so that the plugin does not have to periodically update the playlist.

The user should be able to choose which of these playlists they want to generate.

Useful references:

Navidrome plugin docs: https://www.navidrome.org/docs/usage/features/plugins/
OpenSubsonic api: https://opensubsonic.netlify.app/docs/api-reference/
Listenbrainz api: https://listenbrainz.readthedocs.io/en/latest/users/api/index.html
Navidrome db model: https://github.com/navidrome/navidrome/tree/master/db